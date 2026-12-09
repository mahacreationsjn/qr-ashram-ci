import { OnboardingWizardClient } from "./wizard-client";

export default function OnboardingPage() {
  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-bold text-charcoal">
          School Onboarding Wizard
        </h1>
        <p className="mt-1 text-sm text-slate-500">
          Create a new school record with default classes. Admin account
          details are recorded in the audit log for manual provisioning.
          All fields are encrypted in transit. This action is audited.
        </p>
      </div>
      <OnboardingWizardClient />
    </div>
  );
}
