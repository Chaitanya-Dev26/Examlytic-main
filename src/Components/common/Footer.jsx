/**
 * Footer for the older student pages (Examcode, Diagnostics). Uses their
 * existing `diagnostics-footer` styles; only true statements, no dead links.
 * The redesigned pages use StudentFooter from src/student/ui instead.
 */
const Footer = () => (
  <footer className="diagnostics-footer">
    <div className="footer-container">
      <div className="footer-left">
        <span className="footer-brand">Examlytic</span>
        <span className="footer-copyright">© {new Date().getFullYear()} Examlytic</span>
      </div>
    </div>
  </footer>
);

export default Footer;
