import {
  LandingClosingCta,
  LandingCoreModules,
  LandingFooter,
  LandingHeader,
  LandingHero,
  LandingProblemStatement,
  LandingRoadmap,
  LandingSolutionArchitecture,
  LandingTrustSecurity,
} from "@/components/landing";

export default function Home() {
  return (
    <main className="min-h-screen overflow-x-hidden bg-[linear-gradient(180deg,#f7f8fa_0%,#ffffff_36%,#f7f8fa_100%)]">
      <LandingHeader />
      <LandingHero />
      <LandingProblemStatement />
      <LandingSolutionArchitecture />
      <LandingCoreModules />
      <LandingTrustSecurity />
      <LandingRoadmap />
      <LandingClosingCta />
      <LandingFooter />
    </main>
  );
}
