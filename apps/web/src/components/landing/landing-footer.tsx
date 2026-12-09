export function LandingFooter() {
  return (
    <footer className="landing-shell border-t border-indigo-brand/10 py-8 text-sm text-gray-inst">
      <div className="flex flex-col gap-2 md:flex-row md:items-center md:justify-between">
        <p>QR-Ashram is the public entry to a governance-grade institutional platform.</p>
        <p>© {new Date().getFullYear()} Quantum Rishi. All rights reserved.</p>
      </div>
    </footer>
  );
}
