# Examlytic face service

Identity checks for exams (Phase 8a in `docs/proctoring/ANTI-CHEATING-PLAN.md`). A small
Python server (FastAPI, OpenCV YuNet to find faces, SFace to compare them) that Examlytic
runs next to Supabase. It holds the Supabase service-role key, so it must run on a server
you control, never in the browser.

It started as a collaborator's branch, `feat/face-recognition-microservice` (a login gate).
It was reviewed on 5 Dec 2026 and rebuilt as a per-exam identity check:
- the crash with several students at once is fixed (each request gets its own copy of the models);
- the server chooses the head turn and decides; the browser only sends pictures;
- one photo no longer passes (several frames and a real head turn are required);
- requests are limited in size and number;
- a face that doesn't match is a hint for the teacher, never a lockout.

## What it does

**First photo (asked once).** A student with no reference photo takes their own after signing
in, on the site's "Add your photo" page (`src/student/pages/FirstPhoto.jsx`): a front photo, a
head turn the server picks, and an optional ID card photo. It's saved with `enrolled_by` = the
student. Only one is accepted; an admin's "delete face data" lets them take a new one. If the
service can't be reached, the student carries on and is asked at the next sign-in.

With an exam's **Identity check** setting on (Exam Builder → Proctoring):

1. **Before the exam** (after the consent step), the student:
   - does a short head turn that the server picks (left or right): the face check, compared
     with the student's reference photo;
   - then takes a photo holding their college ID card next to their face. The face printed
     on the card is compared with the reference photo (a hint for the reviewer; card photos
     are small, so a low score never raises a flag).

   The student is told only "done" or "try again" (no clear face was seen). After 3 failed
   tries they continue anyway, and the tries are recorded. They can skip the ID card.
   (Order changed on 11 Dec 2026: face check first, then the card.)
2. **During the exam**, a quiet check every 4–6 minutes compares one webcam frame with:
   - the student's first start photo;
   - without a start photo, the reference photo;
   - without either, the first clear frame.

   Two mismatches in a row raise one `IDENTITY_MISMATCH` flag (yellow) in the Live Monitor
   and the Review queue. Frames with no face, several faces, blur or a turned head are
   recorded as *unclear* and never compared.
3. **For the teacher:**
   - the attempt review shows the photos side by side (Identity section);
   - Students → **Face photos** adds reference photos, one at a time or many at once
     (file name = roll number or email), and deletes a student's face data;
   - it shows whether each photo was taken by the student or uploaded by an admin,
     and the student's ID card photo, if they added one;
   - a start photo can become the reference ("Use as reference").

The service never blocks an exam. If it is down, the exam goes ahead, and the review shows
that no identity check ran.

## Endpoints

| Method | Path | Who | What |
|---|---|---|---|
| GET | `/health` | anyone | models loaded, secrets set |
| POST | `/v1/identity/challenge` | student | `{exam_id}` → a signed head-turn challenge (90 s, single use) |
| POST | `/v1/identity/start` | student | `{exam_id, token, frames[3-8], id_card?}` → `done` or `retry` |
| POST | `/v1/identity/id-card` | student | `{exam_id, check_id, id_card}` → the card photo, attached to the student's own start check from the last 15 min (once) |
| POST | `/v1/identity/during` | student | `{exam_id, attempt_id, frame}` → `{next_in_seconds}` |
| GET | `/v1/identity/enrollment` | student | `{needed}`: true when the student has no reference photo yet |
| POST | `/v1/identity/enroll/challenge` | student | a head-turn challenge for the first photo (409 `ALREADY_ENROLLED` once saved) |
| POST | `/v1/identity/enroll` | student | `{token, photo, frames, id_card?}` → the student's own reference photo, **once**: one clear face, a live head turn by the same person; `retry` with a reason otherwise; a second photo is refused (`ALREADY_ENROLLED`) until an admin deletes the face data |
| POST | `/v1/admin/references` | admin | `{user_id, image}` → reference photo (one clear, front-facing face, ≥80 px) |
| POST | `/v1/admin/references/from-check` | admin | `{check_id}` → a start photo becomes the reference |
| DELETE | `/v1/admin/students/{id}/face-data` | admin | reference, templates and every identity photo of the student |

Callers send their Supabase access token (`Authorization: Bearer …`). A trusted server can
use `X-API-Key: $FACE_SERVICE_API_KEY` for the admin endpoints. Errors are
`{"detail": {"code", "message"}}`.

Limits:
- 16 MB per request, 2 MB per image; images are shrunk to 1280 px;
- 20 challenges or start checks per student per 10 minutes;
- at least 15 s between checks during an exam.

## Data (migration `supabase/migrations/20261213000100_identity_checks.sql`)

- `face_profiles` and `face_templates` hold one reference photo per student, and its template
  encrypted with AES-256-GCM. The key comes from `FACE_EMBEDDING_SECRET`, which is never
  stored in Supabase.
- `attempt_identity_checks` has one row per check: result, scores and photo paths.
  - Only this service writes it.
  - Admins read it through `admin_identity_checks_v1`.
  - Students can't read it.
- Storage bucket `face-references` (private):
  - `{user_id}/reference.jpg`;
  - `{user_id}/reference-id.jpg` (the ID card photo a student took with their own first photo);
  - `checks/{exam_id}/{user_id}/{check_id}.jpg` (+ `-id.jpg` for the ID card photo).
- **Retention:** identity photos and their templates are deleted after `RETENTION_DAYS` (90);
  the result rows stay. The service does this every 6 hours while it runs.

## Run it locally

```bash
cd face-service
python3.11 -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
python scripts/download_models.py      # YuNet + SFace from the OpenCV model zoo (~39 MB)
cp .env.example .env                    # fill in the Supabase URL, the service-role key and two secrets
uvicorn app.main:app --port 8001
```

No `python3.11` on the PATH? With [uv](https://docs.astral.sh/uv/): `uv venv --python 3.11 .venv && uv pip install --python .venv/bin/python -r requirements.txt`.

Then add `VITE_FACE_SERVICE_URL=http://localhost:8001` to the site's `.env` and restart `npm run dev`. (Vite restarts by itself when `.env` changes.)

Make each secret with `python -c "import secrets; print(secrets.token_urlsafe(32))"`.
Changing `FACE_EMBEDDING_SECRET` later makes the stored templates unreadable. The service
then rebuilds each reference template from its photo when it is next needed.

## Tests

```bash
cd face-service && python -m pytest -q
```

The real-model tests need the downloaded models; without them they are skipped.
`tests/fixtures` has two public-domain portraits; never add photos of real students.

## Deploy

```bash
docker build -t examlytic-face .
docker run -p 8001:8001 --env-file .env examlytic-face
```

- **HTTPS:** host it behind HTTPS (e.g. Fly.io, Render, Railway or a VM with Caddy). The exam
  site is served over HTTPS, and browsers refuse calls to plain-HTTP services from it.
- **CORS:** set `CORS_ORIGINS` to the site's address(es).
- **One process:** the rate limits and single-use challenges are kept in memory. For more
  checks at once, raise `MODEL_WORKERS` (each copy of the models uses ~40 MB).
- **Load:** one check takes about 30–80 ms of CPU. A class of 500 checking every 5 minutes
  is under 2 checks a second.

## Honest limits

- **A browser can't prove its camera is real.** Someone who scripts the requests can send
  rendered frames. The head turn stops a photo held up to the camera. The checks during
  the exam, the recording and the reviewer catch the rest.
- **The models can be wrong.** Face models make mistakes with poor light, glasses, a mask, an
  old reference photo, or similar-looking relatives. A mismatch is a reason to look at the
  photos, never a verdict (fairness rules in the plan).
- **The head turn only measures when the nose moves between the eyes.** YuNet's five
  landmarks jitter by up to ~0.15 on a low-resolution picture, so the check requires a turn
  of 0.12 held for two frames. A real 25–40° turn gives 0.15–0.45. If honest students often
  need a second try, lower `min_turn` in `engine/liveness.py`.
