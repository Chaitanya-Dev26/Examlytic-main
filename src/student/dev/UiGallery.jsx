import { useState } from 'react';
import { LuInbox } from 'react-icons/lu';
import {
  Banner,
  Button,
  Card,
  ConfirmDialog,
  EmptyState,
  ErrorState,
  Field,
  Modal,
  Spinner,
  StatusPill,
  StudentShell,
} from '../ui';

/**
 * Every student UI component on one page, for checking the kit by eye.
 * Mounted at /dev/student-ui in development builds only (see App.jsx).
 */
export default function UiGallery() {
  const [modal, setModal] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [code, setCode] = useState('');

  const fakeSubmit = () => {
    setBusy(true);
    setTimeout(() => {
      setBusy(false);
      setConfirm(false);
    }, 1200);
  };

  const section = { display: 'flex', flexDirection: 'column', gap: 'var(--space-4)' };
  const row = { display: 'flex', flexWrap: 'wrap', gap: 'var(--space-3)', alignItems: 'center' };

  return (
    <StudentShell>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-8)' }}>
        <div>
          <h1 className="st-h1">Student UI kit</h1>
          <p className="st-muted" style={{ margin: 'var(--space-2) 0 0' }}>
            Phase 0 of the student redesign. Same colors and type as the admin. Development only.
          </p>
        </div>

        <Card title="Type">
          <div style={section}>
            <h1 className="st-h1">Heading 1 · 32 / 500</h1>
            <h2 className="st-h2">Heading 2 · 24 / 500</h2>
            <h3 className="st-h3">Heading 3 · 17 / 600</h3>
            <p className="st-body" style={{ margin: 0 }}>Body 16 / 400. The quick brown fox jumps over the lazy dog.</p>
            <p className="st-body-2 st-muted" style={{ margin: 0 }}>Body 14, secondary text.</p>
            <span className="st-caption st-muted">Caption 12 / 500</span>
          </div>
        </Card>

        <Card title="Buttons" subtitle="Tab through them to see the focus ring.">
          <div style={section}>
            <div style={row}>
              <Button>Primary</Button>
              <Button variant="secondary">Secondary</Button>
              <Button variant="outline">Outline</Button>
              <Button variant="ghost">Ghost</Button>
              <Button variant="danger">Danger</Button>
            </div>
            <div style={row}>
              <Button size="sm">Small</Button>
              <Button size="lg">Large</Button>
              <Button loading>Saving</Button>
              <Button disabled>Disabled</Button>
              <Spinner />
            </div>
          </div>
        </Card>

        <Card title="Status pills">
          <div style={row}>
            <StatusPill>Not released</StatusPill>
            <StatusPill tone="primary">Opens Fri · 10:00 AM</StatusPill>
            <StatusPill tone="success" dot>Open now</StatusPill>
            <StatusPill tone="warning">Being graded</StatusPill>
            <StatusPill tone="danger">Not passed</StatusPill>
          </div>
        </Card>

        <Card title="Banners">
          <div style={section}>
            <Banner tone="primary">Your answers are saved as you go.</Banner>
            <Banner tone="success" title="Submitted">Your answers were submitted at 11:20 AM.</Banner>
            <Banner tone="warning" title="Recording not uploaded" action={<Button size="sm" variant="outline">Retry</Button>}>
              Your answers were submitted. The screen recording couldn&apos;t upload.
            </Banner>
            <Banner tone="danger">You&apos;re offline. Answers will save when you reconnect.</Banner>
            <Banner>Neutral note.</Banner>
          </div>
        </Card>

        <Card title="Field">
          <div style={{ ...section, maxWidth: 420 }}>
            <Field label="Exam code" placeholder="PHY-7K2Q" value={code} onChange={(e) => setCode(e.target.value)} hint="Three letters, a dash and four characters." />
            <Field label="With an error" defaultValue="ABC" error="Exam code not found. Check it and try again." />
            <Field label="Multiline" multiline placeholder="Type your answer" />
          </div>
        </Card>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))', gap: 'var(--space-6)' }}>
          <Card flush>
            <EmptyState icon={LuInbox} title="No results yet" actions={<Button variant="outline">Enter an exam code</Button>}>
              Exams you take show up here.
            </EmptyState>
          </Card>
          <Card flush>
            <ErrorState onRetry={() => {}}>We couldn&apos;t load your result. Check your connection.</ErrorState>
          </Card>
        </div>

        <Card title="Dialogs" subtitle="Tab stays inside the dialog; Escape closes it; focus returns to the button.">
          <div style={row}>
            <Button variant="outline" onClick={() => setModal(true)}>Open modal</Button>
            <Button onClick={() => setConfirm(true)}>Submit exam…</Button>
          </div>
        </Card>
      </div>

      <Modal
        open={modal}
        onClose={() => setModal(false)}
        title="Technical requirements"
        description="What this exam needs from your device."
        footer={<Button onClick={() => setModal(false)}>Got it</Button>}
      >
        <ul className="st-body-2" style={{ margin: 0, paddingLeft: 18 }}>
          <li>A webcam and microphone</li>
          <li>Chrome, Edge or Firefox, up to date</li>
          <li>Permission to share your entire screen</li>
        </ul>
      </Modal>

      <ConfirmDialog
        open={confirm}
        title="Submit your exam?"
        confirmLabel="Submit exam"
        cancelLabel="Keep working"
        busy={busy}
        onConfirm={fakeSubmit}
        onCancel={() => setConfirm(false)}
      >
        <p className="st-body-2" style={{ margin: 0 }}>
          You answered 27 of 30 questions. After you submit you can&apos;t change your answers.
        </p>
      </ConfirmDialog>
    </StudentShell>
  );
}
