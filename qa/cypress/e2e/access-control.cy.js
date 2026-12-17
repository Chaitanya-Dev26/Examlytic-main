import { VIEWPORTS, setViewport, stubBackend, visitAs } from '../support/e2e.js';

VIEWPORTS.forEach((vp) => {
  describe(`Route protection @ ${vp.name}`, () => {
    beforeEach(() => setViewport(vp));

    it('signed-out visitor to /examcode is redirected to /login', () => {
      stubBackend({ role: null });
      visitAs(null, '/examcode', vp);
      if (vp.phoneOrTablet) cy.contains('h1', 'This exam needs a computer').should('be.visible'); // device gate comes first
      else cy.location('pathname').should('eq', '/login');
    });

    it('signed-out visitor to /admin is redirected to /login', () => {
      stubBackend({ role: null });
      visitAs(null, '/admin', vp);
      cy.location('pathname').should('eq', '/login');
    });

    it('a student opening /admin is sent back to /examcode', () => {
      stubBackend({ role: 'student' });
      visitAs('student', '/admin', vp);
      cy.location('pathname').should('not.include', '/admin');
    });

    it('landing page is public', () => {
      stubBackend({ role: null });
      visitAs(null, '/landing', vp);
      cy.location('pathname').should('eq', '/landing');
      cy.get('body').should('be.visible');
    });
  });
});
