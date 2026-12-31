import React, { useState } from 'react';
import { User } from 'firebase/auth';
import {
  CheckCircle2,
  Clock,
  Link2,
  Mail,
} from 'lucide-react';
import type { DemoRegistrationResponse } from '../services/demoAccessService';
import { COMPANY_BUSINESS_TYPES, INTELSENSE_SUPPORT_EMAIL } from '../types';
import { IntelsenseHologram, IntelsenseLogo } from './IntelsenseBrand';

export interface CompanyRegistrationInput {
  companyName: string;
  companyEmail: string;
  companyWebsite: string;
  businessType: string;
  trialDurationDays: number;
  voluntaryConsent: boolean;
  seedStarterStreams: boolean;
}

interface AuthOnboardingViewProps {
  user: User | null;
  onGoogleSignIn: () => Promise<void>;
  onSignOut: () => Promise<void>;
  onRegisterCompany: (params: CompanyRegistrationInput) => Promise<void>;
  onRegisterForDemoLink: (
    params: CompanyRegistrationInput
  ) => Promise<DemoRegistrationResponse>;
  onOpenDemoLink: (token: string, maskedLink: string) => Promise<void>;
  isIntelsenseAdmin: boolean;
  onEnterAdminConsole?: () => void;
  authError: string;
  demoLinkError?: string;
}

export const AuthOnboardingView: React.FC<AuthOnboardingViewProps> = ({
  user,
  onGoogleSignIn,
  onSignOut,
  onRegisterCompany,
  onRegisterForDemoLink,
  isIntelsenseAdmin,
  onEnterAdminConsole,
  authError,
  demoLinkError,
}) => {
  const [authTab, setAuthTab] = useState<'signin' | 'register'>('register');
  const [companyName, setCompanyName] = useState('');
  const [companyEmail, setCompanyEmail] = useState(user?.email || '');
  const [companyWebsite, setCompanyWebsite] = useState('');
  const [businessType, setBusinessType] = useState<string>(COMPANY_BUSINESS_TYPES[0]);
  const [voluntaryConsent, setVoluntaryConsent] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState('');
  const [issuedAccess, setIssuedAccess] = useState<DemoRegistrationResponse | null>(null);

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError('');

    const cleanName = companyName.trim();
    const cleanEmail = companyEmail.trim();
    const cleanWebsite = companyWebsite.trim();

    if (cleanName.length < 2) {
      setFormError('Please enter your company name.');
      return;
    }
    if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      setFormError('Please enter a valid company email ID.');
      return;
    }
    if (cleanWebsite.length < 3 || !cleanWebsite.includes('.')) {
      setFormError('Please enter a valid company website (e.g., https://company.com).');
      return;
    }
    if (!businessType) {
      setFormError('Please select your company business type.');
      return;
    }
    if (!voluntaryConsent) {
      setFormError(
        'Please confirm that you are registering voluntarily for the 7-day demo evaluation.'
      );
      return;
    }

    const payload: CompanyRegistrationInput = {
      companyName: cleanName,
      companyEmail: cleanEmail,
      companyWebsite: cleanWebsite,
      businessType,
      trialDurationDays: 7,
      voluntaryConsent,
      seedStarterStreams: true,
    };

    setSubmitting(true);
    try {
      if (user) {
        await onRegisterCompany(payload);
      } else {
        const result = await onRegisterForDemoLink(payload);
        setIssuedAccess(result);
      }
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Registration failed.');
    } finally {
      setSubmitting(false);
    }
  };

  const renderIssuedAccessCard = (access: DemoRegistrationResponse) => {
    const expiryDate = new Date(access.expiresAt).toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    });
    const senderAddress = access.emailSender || INTELSENSE_SUPPORT_EMAIL;

    return (
      <div className="space-y-4">
        <div
          className={`p-4 border rounded-xl space-y-1.5 ${
            access.emailSent
              ? 'bg-emerald-50 border-emerald-200'
              : 'bg-amber-50 border-amber-200'
          }`}
        >
          <div
            className={`flex items-center gap-2 font-semibold text-sm ${
              access.emailSent ? 'text-emerald-800' : 'text-amber-900'
            }`}
          >
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            {access.emailSent
              ? `Direct Access Link Emailed to ${access.company.companyEmail}`
              : '7-Day Masked Direct Access Link Ready'}
          </div>
          <p
            className={`text-xs leading-relaxed ${
              access.emailSent ? 'text-emerald-900' : 'text-amber-800'
            }`}
          >
            {access.emailSent ? (
              <>
                Sent from <strong className="font-mono">{senderAddress}</strong>. To access
                Safety Vision anytime during the demo phase, <strong>use this same link</strong>.
                It will remain active for <strong>7 days</strong> (until{' '}
                <strong>{expiryDate}</strong>).
              </>
            ) : (
              <>
                To access Safety Vision anytime during the demo phase,{' '}
                <strong>use this same link</strong> (active for <strong>7 days</strong>, until{' '}
                <strong>{expiryDate}</strong>). Automatic email delivery from{' '}
                <strong className="font-mono">{senderAddress}</strong> could not complete
                {access.emailError ? `: ${access.emailError}` : '.'}
              </>
            )}
          </p>
        </div>

        <div className="w-full py-2.5 px-4 bg-[#0B4DD8] text-white text-sm font-semibold rounded-lg flex items-center justify-center gap-2">
          <Mail className="w-4 h-4 shrink-0" />
          <span>Check your email for login access</span>
        </div>

        {formError && <p className="text-xs text-red-600 font-medium">{formError}</p>}

        <button
          type="button"
          onClick={() => {
            setIssuedAccess(null);
            setFormError('');
          }}
          className="text-xs text-slate-500 hover:text-slate-800 underline"
        >
          Register another company
        </button>
      </div>
    );
  };

  const renderRegistrationForm = () => (
    <form onSubmit={handleRegister} className="space-y-4">
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div>
          <label className="block text-xs font-medium text-slate-700 mb-1">
            Company Name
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
            Company Email ID
          </label>
          <input
            type="email"
            value={companyEmail}
            onChange={(e) => setCompanyEmail(e.target.value)}
            placeholder="safety@company.com"
            className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus-visible:outline-2 focus-visible:outline-[#0B4DD8]"
            required
          />
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div>
          <label className="block text-xs font-medium text-slate-700 mb-1">
            Company Website
          </label>
          <input
            type="text"
            value={companyWebsite}
            onChange={(e) => setCompanyWebsite(e.target.value)}
            placeholder="https://company.com"
            className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus-visible:outline-2 focus-visible:outline-[#0B4DD8]"
            required
          />
        </div>

        <div>
          <label className="block text-xs font-medium text-slate-700 mb-1">
            Company Business Type
          </label>
          <select
            value={businessType}
            onChange={(e) => setBusinessType(e.target.value)}
            className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white focus-visible:outline-2 focus-visible:outline-[#0B4DD8]"
            required
          >
            {COMPANY_BUSINESS_TYPES.map((type) => (
              <option key={type} value={type}>
                {type}
              </option>
            ))}
          </select>
        </div>
      </div>

      <div className="flex items-start gap-2.5 p-3 bg-slate-50 border border-slate-200 rounded-lg text-xs text-slate-700">
        <Clock className="w-4 h-4 text-[#0B4DD8] mt-0.5 shrink-0" />
        <p className="leading-relaxed">
          <strong className="text-[#072B7A]">7-Day Demo Access Link:</strong> After registration,
          you receive a personal masked link by email to log in directly without a separate
          sign-in. Use the same link anytime—it stays active for <strong>7 days</strong> during
          the demo phase.
        </p>
      </div>

      <label className="flex items-start gap-2.5 p-3 bg-blue-50/60 border border-blue-200 rounded-lg cursor-pointer">
        <input
          type="checkbox"
          checked={voluntaryConsent}
          onChange={(e) => setVoluntaryConsent(e.target.checked)}
          className="mt-0.5 rounded border-blue-400 text-[#0B4DD8] focus:ring-[#0B4DD8]"
          required
        />
        <span className="text-xs text-slate-800 leading-relaxed">
          I am registering voluntarily to evaluate Safety Vision (7-day demo phase, 1 RTSP stream allowed).
        </span>
      </label>

      {(formError || demoLinkError || authError) && (
        <p className="text-xs text-red-600 font-medium">
          {formError || demoLinkError || authError}
        </p>
      )}

      <button
        type="submit"
        disabled={submitting}
        className="w-full py-2.5 px-4 bg-[#0B4DD8] hover:bg-[#083CB0] text-white text-sm font-semibold rounded-lg transition-colors flex items-center justify-center gap-2 disabled:opacity-50"
      >
        <Link2 className="w-4 h-4" />
        {submitting
          ? 'Generating 7-Day Direct Access Link...'
          : user
            ? 'Complete Registration & Launch'
            : 'Register & Send 7-Day Direct Login Link'}
      </button>
    </form>
  );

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
          <span className="whitespace-nowrap shrink-0">7-Day Direct Demo Access</span>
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
            onClick={() => setAuthTab('register')}
            className="px-4 py-2 text-xs font-semibold text-[#0B4DD8] bg-white hover:bg-blue-50 rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            7-Day Free Demo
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
        </div>

        {/* Right Card: Sign In OR Register for 7-Day Masked Link Demo */}
        <div className="lg:col-span-6">
          {!user ? (
            <div className="bg-white border border-blue-100 rounded-xl p-7 space-y-5 shadow-xs">
              {/* Segmented Tab Switcher */}
              <div className="grid grid-cols-2 p-1 bg-slate-100 rounded-lg">
                <button
                  type="button"
                  onClick={() => {
                    setAuthTab('signin');
                    setFormError('');
                  }}
                  className={`py-2 text-xs font-semibold rounded-md transition-colors ${
                    authTab === 'signin'
                      ? 'bg-white text-[#072B7A] shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Admin Sign In
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setAuthTab('register');
                    setFormError('');
                  }}
                  className={`py-2 text-xs font-semibold rounded-md transition-colors ${
                    authTab === 'register'
                      ? 'bg-[#0B4DD8] text-white shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Register (7-Day Demo)
                </button>
              </div>

              {authTab === 'signin' ? (
                <div className="space-y-5">
                  <div>
                    <h2 className="text-xl font-display font-semibold text-[#072B7A]">
                      Access Safety Vision
                    </h2>
                    <p className="text-xs text-slate-500 mt-1">
                      Intelsense Admins sign in with Google below. Registered demo companies
                      can open the personal masked link sent to their email to log in directly.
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

                  {(demoLinkError || authError) && (
                    <p className="text-xs text-red-600 font-medium">
                      {demoLinkError || authError}
                    </p>
                  )}

                  <div className="p-3.5 bg-blue-50/50 border border-blue-100 rounded-lg flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs text-slate-700">
                      New company? Get a <strong>7-day direct access link</strong> by email.
                    </span>
                    <button
                      type="button"
                      onClick={() => setAuthTab('register')}
                      className="text-xs font-semibold text-[#0B4DD8] hover:underline whitespace-nowrap shrink-0"
                    >
                      Register Company →
                    </button>
                  </div>

                  <div className="pt-3 border-t border-slate-100 space-y-1.5 text-xs text-slate-500">
                    <p>
                      Demo phase masked links remain active for 7 days and allow 1 RTSP stream. For additional streams, contact {INTELSENSE_SUPPORT_EMAIL}.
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
              ) : issuedAccess ? (
                renderIssuedAccessCard(issuedAccess)
              ) : (
                <div className="space-y-4">
                  <div>
                    <h2 className="text-lg font-display font-semibold text-[#072B7A]">
                      Register for 7-Day Free Demo
                    </h2>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Enter your basic company details to receive your direct masked login link.
                    </p>
                  </div>
                  {renderRegistrationForm()}
                </div>
              )}
            </div>
          ) : (
            <div className="bg-white border border-blue-100 rounded-xl p-7 space-y-5 shadow-xs">
              <div className="flex flex-wrap items-start justify-between gap-3 pb-4 border-b border-slate-100">
                <div>
                  <h2 className="text-lg font-display font-semibold text-[#072B7A]">
                    Company Free Trial Registration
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

              {renderRegistrationForm()}
            </div>
          )}
        </div>
      </main>
    </div>
  );
};
