import { LandingHeader } from "./landing-header";
import { LandingFooter } from "./landing-footer";

export function PublicPageShell({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <main className="min-h-screen bg-ivory">
      <LandingHeader />
      <div className="landing-shell py-12 md:py-20">{children}</div>
      <LandingFooter />
    </main>
  );
}
