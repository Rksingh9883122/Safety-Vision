import React, { useState } from 'react';
import { User } from 'firebase/auth';
import {
  Camera,
  CheckCircle2,
  Cpu,
  Mail,
} from 'lucide-react';
import { INTELSENSE_SUPPORT_EMAIL } from '../types';
import { IntelsenseHologram, IntelsenseLogo } from './IntelsenseBrand';

interface AuthOnboardingViewProps {
  user: User | null;
  onGoogleSignIn: () => Promise<void>;
  onSignOut: () => Promise<void>;
  onRegisterCompany: (params: {
    companyName: string;
    adminName: string;
    trialDurationDays: number;
    voluntaryConsent: boolean;
    seedStarterStreams: boolean;
  }) => Promise<void>;
  isIntelsenseAdmin: boolean;
  onEnterAdminConsole?: () => void;
  authError: string;
}

export const AuthOnboardingView: React.FC<AuthOnboardingViewProps> = ({
  user,
  onGoogleSignIn,
  onSignOut,
  onRegisterCompany,
  isIntelsenseAdmin,
  onEnterAdminConsole,
  authError,
}) => {
  const [companyName, setCompanyName] = useState('');
  const [adminName, setAdminName] = useState(user?.displayName || '');
  const [trialDays, setTrialDays] = useState<number>(14);
  const [voluntaryConsent, setVoluntaryConsent] = useState(false);
  const [seedStarterStreams, setSeedStarterStreams] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState('');

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError('');
    if (!companyName.trim() || !adminName.trim()) {
      setFormError('Please provide both your company name and administrator name.');
      return;
    }
    if (!voluntaryConsent) {
      setFormError(
        'Please confirm that you are registering voluntarily to evaluate Safety Vision performance.'
      );
      return;
    }

    setSubmitting(true);
    try {
      await onRegisterCompany({
        companyName: companyName.trim(),
        adminName: adminName.trim(),
        trialDurationDays: trialDays,
        voluntaryConsent,
        seedStarterStreams,
      });
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Registration failed.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#F4F7FC] flex flex-col">
      {/* Intelsense.org Royal Blue Top Bar */}
      <header className="bg-[#0B4DD8] border-b border-[#083CB0] px-6 py-3 flex items-center justify-between gap-8">
        <div className="flex items-center gap-3 shrink-0">
          <IntelsenseLogo heightClass="h-9" />
          <span className="text-base font-display font-bold tracking-tight text-white whitespace-nowrap shrink-0">
            Safety Vision
          </span>
        </div>

        <div className="hidden md:flex items-center gap-6 text-xs text-blue-100">
          <span className="whitespace-nowrap shrink-0">RTSP Compliance Monitoring</span>
          <span aria-hidden="true">·</span>
          <span className="whitespace-nowrap shrink-0">5-Camera Free Evaluation</span>
          <span aria-hidden="true">·</span>
          <a
            href={`mailto:${INTELSENSE_SUPPORT_EMAIL}`}
            className="text-white font-medium hover:underline whitespace-nowrap shrink-0"
          >
            {INTELSENSE_SUPPORT_EMAIL}
          </a>
        </div>

        {user ? (
          <button
            type="button"
            onClick={onSignOut}
            className="px-4 py-2 text-xs font-semibold text-[#0B4DD8] bg-white hover:bg-blue-50 rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            Sign Out
          </button>
        ) : (
          <button
            type="button"
            onClick={onGoogleSignIn}
            className="px-4 py-2 text-xs font-semibold text-[#0B4DD8] bg-white hover:bg-blue-50 rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            Continue with Google
          </button>
        )}
      </header>

      <main className="flex-1 max-w-6xl w-full mx-auto px-6 py-12 grid grid-cols-1 lg:grid-cols-12 gap-10 items-center">
        {/* Left Value & Architecture Overview */}
        <div className="lg:col-span-6 space-y-6">
          <IntelsenseHologram
            size="lg"
            label="Safety Vision by Intelsense Solutions"
          />

          <h1 className="text-3xl sm:text-4xl font-display font-bold text-[#072B7A] tracking-tight text-balance leading-tight">
            Monitor Every Location Stream and PPE Observation in Real Time
          </h1>
          <p className="text-sm sm:text-base text-slate-600 leading-relaxed max-w-xl">
            Connect RTSP camera streams across factory zones, bifurcate every PPE
            detection by equipment type, inspect location heat maps and multi-horizon
            trends, and download 5-second incident clips or annotated snapshots.
          </p>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2">
            <div className="bg-white border border-blue-100 rounded-xl p-4 space-y-1.5">
              <div className="flex items-center gap-2 text-[#0B4DD8] font-semibold text-sm">
                <Camera className="w-4 h-4" />
                Company Admin Evaluation
              </div>
              <p className="text-xs text-slate-600 leading-relaxed">
                Seamless Google account sign-in with access to add up to 5 RTSP camera
                streams for a 1-week to 1-month free performance evaluation.
              </p>
            </div>

            <div className="bg-white border border-blue-100 rounded-xl p-4 space-y-1.5">
              <div className="flex items-center gap-2 text-[#0E7A20] font-semibold text-sm">
                <Cpu className="w-4 h-4" />
                Intelsense Model Governance
              </div>
              <p className="text-xs text-slate-600 leading-relaxed">
                Centralized control of trained object-detection weights, accuracy &amp;
                drift telemetry, company access, and support via{' '}
                <span className="font-mono text-slate-800">{INTELSENSE_SUPPORT_EMAIL}</span>.
              </p>
            </div>
          </div>
        </div>

        {/* Right Card: Sign In OR Company Registration */}
        <div className="lg:col-span-6">
          {!user ? (
            <div className="bg-white border border-slate-200 rounded-xl p-8 space-y-6">
              <div>
                <h2 className="text-xl font-display font-semibold text-slate-900">
                  Access Safety Vision
                </h2>
                <p className="text-xs text-slate-500 mt-1">
                  Use your Google account for seamless Company Admin or Intelsense Admin
                  authentication.
                </p>
              </div>

              <button
                type="button"
                onClick={onGoogleSignIn}
                className="w-full py-3 px-4 bg-white hover:bg-slate-50 text-slate-800 border border-slate-300 text-sm font-semibold rounded-lg transition-colors flex items-center justify-center gap-3 shadow-xs"
              >
                <svg className="w-5 h-5" viewBox="0 0 48 48" aria-hidden="true">
                  <path
                    fill="#EA4335"
                    d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
                  />
                  <path
                    fill="#4285F4"
                    d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
                  />
                  <path
                    fill="#FBBC05"
                    d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
                  />
                  <path
                    fill="#34A853"
                    d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
                  />
                </svg>
                Sign in with Google
              </button>

              {authError && (
                <p className="text-xs text-red-600 font-medium">{authError}</p>
              )}

              <div className="pt-4 border-t border-slate-100 space-y-2 text-xs text-slate-500">
                <p>
                  Free evaluation accounts include 5 RTSP camera streams for 7–30 days.
                </p>
                <p className="flex items-center gap-1.5">
                  <Mail className="w-3.5 h-3.5 text-slate-400" />
                  Admin &amp; enterprise inquiries:{' '}
                  <a
                    href={`mailto:${INTELSENSE_SUPPORT_EMAIL}`}
                    className="text-[#0B4DD8] font-medium hover:underline"
                  >
                    {INTELSENSE_SUPPORT_EMAIL}
                  </a>
                </p>
              </div>
            </div>
          ) : (
            <div className="bg-white border border-blue-100 rounded-xl p-7 space-y-5">
              <div className="flex flex-wrap items-start justify-between gap-3 pb-4 border-b border-slate-100">
                <div>
                  <h2 className="text-lg font-display font-semibold text-[#072B7A]">
                    Company Admin Registration
                  </h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Signed in as <span className="font-mono text-slate-700">{user.email}</span>
                  </p>
                </div>
                {isIntelsenseAdmin && onEnterAdminConsole && (
                  <button
                    type="button"
                    onClick={onEnterAdminConsole}
                    className="px-3 py-1.5 text-xs font-semibold text-[#0B4DD8] bg-blue-50 hover:bg-blue-100 rounded-lg transition-colors whitespace-nowrap shrink-0"
                  >
                    Open Intelsense Admin Console
                  </button>
                )}
              </div>

              <form onSubmit={handleRegister} className="space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Company / Facility Name
                    </label>
                    <input
                      type="text"
                      value={companyName}
                      onChange={(e) => setCompanyName(e.target.value)}
                      placeholder="Apex Manufacturing Ltd."
                      className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus-visible:outline-2 focus-visible:outline-[#0B4DD8]"
                      required
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Company Admin Name
                    </label>
                    <input
                      type="text"
                      value={adminName}
                      onChange={(e) => setAdminName(e.target.value)}
                      placeholder="Raj Singh"
                      className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus-visible:outline-2 focus-visible:outline-[#0B4DD8]"
                      required
                    />
                  </div>
                </div>

                <div>
                  <span className="block text-xs font-medium text-slate-700 mb-1.5">
                    Free Trial Access Window (1 Week to 1 Month)
                  </span>
                  <div className="grid grid-cols-3 gap-2">
                    {[
                      { days: 7, label: '1 Week (7d)' },
                      { days: 14, label: '2 Weeks (14d)' },
                      { days: 30, label: '1 Month (30d)' },
                    ].map((opt) => (
                      <button
                        key={opt.days}
                        type="button"
                        onClick={() => setTrialDays(opt.days)}
                        className={`px-3 py-2 text-xs font-medium rounded-lg border transition-colors ${
                          trialDays === opt.days
                            ? 'bg-[#0B4DD8] border-[#0B4DD8] text-white'
                            : 'bg-white border-slate-200 text-slate-700 hover:bg-blue-50/40'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                  <p className="text-[11px] text-slate-500 mt-1.5">
                    Includes access to add up to 5 RTSP camera streams during your free service evaluation.
                  </p>
                </div>

                <label className="flex items-start gap-2.5 p-3 bg-slate-50 border border-slate-200 rounded-lg cursor-pointer">
                  <input
                    type="checkbox"
                    checked={seedStarterStreams}
                    onChange={(e) => setSeedStarterStreams(e.target.checked)}
                    className="mt-0.5 rounded border-slate-300 text-[#0B4DD8] focus:ring-[#0B4DD8]"
                  />
                  <span className="text-xs text-slate-700 leading-relaxed">
                    Initialize workspace with 3 sample RTSP streams and bifurcated PPE observations (you can add up to 5 streams total).
                  </span>
                </label>

                <label className="flex items-start gap-2.5 p-3 bg-blue-50/60 border border-blue-200 rounded-lg cursor-pointer">
                  <input
                    type="checkbox"
                    checked={voluntaryConsent}
                    onChange={(e) => setVoluntaryConsent(e.target.checked)}
                    className="mt-0.5 rounded border-blue-400 text-[#0B4DD8] focus:ring-[#0B4DD8]"
                    required
                  />
                  <span className="text-xs text-slate-800 leading-relaxed">
                    I confirm that I am registering at my own will to evaluate Safety Vision application performance during the free service trial period.
                  </span>
                </label>

                {formError && (
                  <p className="text-xs text-red-600 font-medium">{formError}</p>
                )}

                <button
                  type="submit"
                  disabled={submitting}
                  className="w-full py-2.5 px-4 bg-[#0B4DD8] hover:bg-[#083CB0] text-white text-sm font-semibold rounded-lg transition-colors flex items-center justify-center gap-2 disabled:opacity-50"
                >
                  <CheckCircle2 className="w-4 h-4" />
                  {submitting
                    ? 'Provisioning Workspace...'
                    : 'Confirm Voluntary Registration & Launch'}
                </button>
              </form>
            </div>
          )}
        </div>
      </main>
    </div>
  );
};
