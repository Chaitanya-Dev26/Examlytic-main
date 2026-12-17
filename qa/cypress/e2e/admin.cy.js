import { VIEWPORTS, setViewport, stubBackend, visitAs } from '../support/e2e.js';

const exams = [
  { id: 'e1', title: 'Physics Midterm', status: 'published', duration: 60, created_at: '2026-01-01T00:00:00Z', exam_code: 'PHY-7K2Q', is_active: true, questions: [] },
];

VIEWPORTS.forEach((vp) => {
  describe(`Admin console @ ${vp.name}`, () => {
    beforeEach(() => {
      setViewport(vp);
      stubBackend({ role: 'admin', tables: { exams }, rpc: {} });
    });

    it('admin stays on /admin (not redirected) and the shell renders', () => {
      visitAs('admin', '/admin', vp);
      cy.location('pathname').should('match', /^\/admin/);
      cy.get('#root').children().should('have.length.at.least', 1);
      cy.get('body').invoke('text').should('not.match', /This exam needs a computer/);
    });

    it('admin exams list route loads without redirecting to login', () => {
      visitAs('admin', '/admin/exams', vp);
      cy.location('pathname').should('include', '/admin');
      cy.get('a, button').should('have.length.at.least', 1);
    });

    it('never calls a real host: every request goes to the stubbed backend or localhost', () => {
      const external = [];
      cy.intercept({ url: /^https?:\/\/(?!127\.0\.0\.1|localhost).*/ }, (req) => { external.push(req.url); req.reply({ statusCode: 200, body: {} }); });
      visitAs('admin', '/admin', vp);
      cy.wait(1000).then(() => {
        const bad = external.filter((u) => /supabase\.co/.test(u));
        expect(bad, 'real Supabase calls').to.deep.equal([]);
      });
    });
  });
});
