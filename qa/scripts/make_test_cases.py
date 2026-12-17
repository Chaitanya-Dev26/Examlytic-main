# Generates docs/test-cases.xlsx. Status is "Pass" ONLY where an automated test (named in Evidence) verified it.
from openpyxl import Workbook
from openpyxl.styles import Font, PatternFill, Alignment
P = "Pass"; N = "Not Run"
C = [
("Login","Login page loads on desktop","App running; signed out","1. Open /login at 1280x800","Heading 'Sign in to start your exam.' and enabled 'Continue with Google' button visible","High",P,"Cypress login.cy.js; Selenium chrome"),
("Login","Sign-in steps listed","Signed out","1. Open /login","At least 3 numbered steps and privacy note are shown","Low",P,"Cypress login.cy.js; Selenium chrome"),
("Login","Unlisted/cancelled Google sign-in shows banner","Signed out","1. Open /login?error=access_denied&error_description=Sign-in was cancelled","Banner 'Sign-in didn't finish.' with the description","High",P,"Cypress login.cy.js"),
("Login","Phone/tablet blocked on login","iPhone / iPad user agent","1. Open /login on phone and tablet","'This exam needs a computer' shown; no Google button","High",P,"Cypress login.cy.js (iphone-x, ipad-2)"),
("Login","Narrow desktop window warning","Desktop browser","1. Resize window to 600px 2. Open /login","'Make this window a bit larger' shown; restored at >=760px","Medium",P,"Selenium chrome; Jest deviceGate"),
("Login","Real Google OAuth round trip","Real Google test account","1. Click Continue with Google 2. Pick account","Redirects back signed in; student lands on /examcode","High",N,"Needs real Google/Supabase"),
("Login","Non-roster email refused","Email not on roster","1. Sign in with unlisted Google account","Signed out with 'not registered' message","High",N,"Needs real backend"),
("Access control","Signed-out /examcode redirects","Signed out","1. Open /examcode","Redirected to /login","High",P,"Cypress access-control.cy.js; Selenium"),
("Access control","Signed-out /admin redirects","Signed out","1. Open /admin","Redirected to /login","High",P,"Cypress access-control.cy.js; Selenium"),
("Access control","Student cannot open admin","Signed in as student","1. Open /admin","Redirected away from /admin","High",P,"Cypress access-control.cy.js"),
("Access control","Landing page is public","Signed out","1. Open /landing","Page renders, no redirect","Low",P,"Cypress; Selenium"),
("Exam code","Exam code page shows for student","Student signed in, desktop","1. Open /examcode","'Enter your exam code' shown","High",P,"Cypress student-exam-code.cy.js"),
("Exam code","Code auto-formats","Student on /examcode","1. Type phy7k2q","Field shows PHY-7K2Q","Medium",P,"Cypress; Jest formatCode"),
("Exam code","Too-short code rejected","Student on /examcode","1. Type phy7 2. Submit","'too short' error; no server call","Medium",P,"Cypress; Jest codeToSubmit"),
("Exam code","Empty code rejected","Student on /examcode","1. Submit empty","'Enter the exam code your teacher gave you.'","Medium",P,"Jest codeToSubmit"),
("Exam code","Digits cannot start the code","Student on /examcode","1. Type 123ABC","Leading digits dropped; first 3 chars are letters","Low",P,"Jest formatCode"),
("Exam code","Pasted exam link accepted","Student on /examcode","1. Paste link containing exam id or code","Exam id/code extracted","Medium",P,"Jest codeFromLink"),
("Exam code","Valid code opens exam intro","Real exam exists","1. Enter valid code","Exam intro page opens","High",N,"Needs real backend"),
("Exam code","Wrong/unknown code","Real backend","1. Enter ABC-0000","Clear 'not found' message","Medium",N,"Needs real backend"),
("Exam start","Device check (camera/mic) gate","Camera available","1. Start exam 2. Deny camera","Cannot proceed; guidance shown","High",N,"Needs real camera"),
("Exam start","Fullscreen required","Exam started","1. Start attempt","Fullscreen entered; exiting logs violation","High",N,"Needs real browser session"),
("Exam start","Phone/tablet cannot start exam","iPhone UA","1. Open /examcode","'This exam needs a computer'","High",P,"Cypress student-exam-code.cy.js"),
("Timer","Remaining time computed from server start","Attempt started","1. Compute remaining at t=60s of 3600s","3540 s","High",P,"Jest remainingSeconds"),
("Timer","Time never negative at/after deadline","Attempt started","1. Evaluate at deadline and after","0 seconds","High",P,"Jest remainingSeconds"),
("Timer","Heartbeat paused near deadline","Attempt running","1. Evaluate within 3 s of expiry","No heartbeat sent","Medium",P,"Jest shouldSendHeartbeat"),
("Timer","Auto-submit retry backoff","Time ran out, network down","1. Observe retries","4s, 8s, 16s then every 20s","Medium",P,"Jest autoSubmitRetryDelay"),
("Timer","Countdown visible and decreasing","Attempt running","1. Watch timer 10 s","Timer decreases once per second","High",N,"Needs real exam page"),
("Refresh","Refresh resumes attempt with time left","In-progress attempt","1. Reload page","Same attempt resumes with remaining time","High",P,"Jest attemptOnOpen (logic only; UI not run)"),
("Refresh","Refresh keeps answers","Answered 2 questions","1. Reload","Answers restored","High",N,"Needs real backend"),
("Submit","MCQ grading 100%","Exam with MCQs","1. Answer all correctly","Score 100","High",P,"Jest grading"),
("Submit","Partial grading rounds to 2 decimals","3 questions","1. Answer 1 right","Score 33.33","Medium",P,"Jest grading"),
("Submit","Ungradable exam never shows fake 0","No answer keys","1. Submit","Score null / pending, not 0","High",P,"Jest grading"),
("Submit","Expired submit refused, answers kept locally","Deadline passed","1. Submit late","Server refusal handled, status expired","High",P,"Jest readSubmitResult"),
("Submit","Manual submit confirmation","Attempt running","1. Click Submit","Confirm dialog; then done page","High",N,"Needs real exam page"),
("Retakes","Second attempt blocked","Attempt already submitted","1. Reopen exam","Done page, no new attempt","High",P,"Jest attemptOnOpen (logic)"),
("Retakes","Allowed retake gives fresh attempt","Admin allowed retake","1. Reopen exam","New attempt with full duration","High",P,"Jest attemptOnOpen (logic)"),
("Violations","Tab switch logged and visible to admin","Attempt running","1. Switch tab","Violation logged; admin sees alert","High",N,"Needs real proctoring session"),
("Violations","Terminated attempt shows terminated status","Attempt terminated","1. Reopen","Done page with 'terminated'","Medium",P,"Jest attemptOnOpen"),
("Admin","Admin console opens without redirect","Admin signed in","1. Open /admin","Stays on /admin; shell renders (3 viewports)","High",P,"Cypress admin.cy.js"),
("Admin","Question needs text, 4 options, valid marks","Admin creating MCQ","1. Leave fields blank / marks 0 or 101","Publish-blocking issues listed","High",P,"Jest questionIssues"),
("Admin","Import questions JSON validation","Admin on import","1. Upload bad JSON / empty / wrong type","Clear error per rule","Medium",P,"Jest parseImportedJson"),
("Admin","Exam status shown correctly","Admin exam list","1. View draft/scheduled/open/closed exams","Derived status matches window","Medium",P,"Jest examStatus"),
("Admin","Data never leaves to real DB in tests","Test env","1. Run E2E","No requests to supabase.co","High",P,"Cypress admin.cy.js"),
]
wb = Workbook(); ws = wb.active; ws.title = "Test Cases"
ws.append(["ID","Module","Title","Preconditions","Steps","Expected","Priority","Status","Evidence / Notes"])
for i,(m,t,pre,st,ex,pr,s,ev) in enumerate(C,1):
    ws.append([f"TC-{i:03d}",m,t,pre,st,ex,pr,s,ev])
for c in ws[1]:
    c.font = Font(bold=True, color="FFFFFF"); c.fill = PatternFill("solid", fgColor="1F4E78")
for col,w in zip("ABCDEFGHI",[9,16,40,30,42,48,10,10,40]): ws.column_dimensions[col].width = w
for row in ws.iter_rows(min_row=2):
    for c in row: c.alignment = Alignment(wrap_text=True, vertical="top")
ws.freeze_panes = "A2"
wb.save("docs/test-cases.xlsx")
print(len(C), sum(1 for x in C if x[6]==P))
