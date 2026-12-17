import { VIEWPORTS, setViewport, stubBackend, visitAs } from '../support/e2e.js';

VIEWPORTS.forEach((vp) => {
  describe(`Login page @ ${vp.name}`, () => {
    beforeEach(() => { setViewport(vp); stubBackend({ role: null }); });

    if (vp.phoneOrTablet) {
      it('shows "This exam needs a computer" on a phone/tablet', () => {
        visitAs(null, '/login', vp);
        cy.contains('h1', 'This exam needs a computer').should('be.visible');
        cy.contains('button', 'Continue with Google').should('not.exist');
      });
    } else {
      it('shows the sign-in card with a Google button', () => {
        visitAs(null, '/login', vp);
        cy.contains('h1', 'Sign in to start your exam.').should('be.visible');
        cy.contains('h2', 'Welcome').should('be.visible');
        cy.contains('button', 'Continue with Google').should('be.visible').and('be.enabled');
      });
      it('shows the three steps and footer note', () => {
        visitAs(null, '/login', vp);
        cy.get('.st-login__steps li').should('have.length.at.least', 3);
        cy.contains('Examlytic never sees it').should('be.visible');
      });
      it('shows a clear banner when Google refuses an unlisted account', () => {
        visitAs(null, '/login?error=access_denied&error_description=Sign-in+was+cancelled', vp);
        cy.contains("Sign-in didn't finish.").should('be.visible');
        cy.contains('Sign-in was cancelled').should('be.visible');
      });
    }
  });
});
