import { VIEWPORTS, setViewport, stubBackend, visitAs } from '../support/e2e.js';

VIEWPORTS.forEach((vp) => {
  describe(`Student exam-code entry @ ${vp.name}`, () => {
    beforeEach(() => { setViewport(vp); stubBackend({ role: 'student' }); });

    if (vp.phoneOrTablet) {
      it('students on a phone/tablet are told to use a computer', () => {
        visitAs('student', '/examcode', vp);
        cy.contains('h1', 'This exam needs a computer').should('be.visible');
      });
    } else {
      it('shows the exam code page for a signed-in student', () => {
        visitAs('student', '/examcode', vp);
        cy.contains('h1', 'Enter your exam code').should('be.visible');
      });
      it('auto-formats the typed code as ABC-1234', () => {
        visitAs('student', '/examcode', vp);
        cy.get('input').first().type('phy7k2q').should('have.value', 'PHY-7K2Q');
      });
      it('refuses a code that is too short without calling the server', () => {
        cy.intercept('POST', '**/rpc/resolve_exam_code_v1', cy.spy().as('resolve'));
        visitAs('student', '/examcode', vp);
        cy.get('input').first().type('phy7');
        cy.get('form button[type=submit], button[type=submit]').first().click();
        cy.contains('too short').should('be.visible');
        cy.get('@resolve').should('not.have.been.called');
      });
    }
  });
});
