import React from 'react';
import { ArrowLeft, FileText, Shield } from 'lucide-react';

interface LegalPageProps {
  page: 'terms' | 'privacy';
  onNavigatePath: (path: string) => void;
}

export const LegalPage: React.FC<LegalPageProps> = ({ page, onNavigatePath }) => {
  const isTerms = page === 'terms';

  const handleLinkClick = (e: React.MouseEvent<HTMLAnchorElement>, path: string) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
    e.preventDefault();
    onNavigatePath(path);
  };

  return (
    <div className="min-h-screen bg-[#08080A] text-white flex flex-col">
      {/* Top Branding Bar */}
      <header className="sticky top-0 z-20 bg-[#0B0B0E]/90 backdrop-blur-xl border-b border-[#1E1E26]">
        <div className="max-w-4xl mx-auto px-5 py-4 flex flex-wrap items-center justify-between gap-3">
          <a
            href="/"
            onClick={(e) => handleLinkClick(e, '/')}
            className="flex items-center gap-2.5 group"
          >
            <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-[#EE4216] to-[#B92808] flex items-center justify-center font-black text-sm text-white shadow-lg shadow-[#EE4216]/30">
              RP
            </div>
            <div>
              <div className="flex items-center gap-1.5">
                <span className="text-sm font-extrabold tracking-tight text-white">Rupa</span>
                <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-[#1B1B22] border border-[#2C2C38] text-zinc-300">
                  BY ENCIF
                </span>
              </div>
              <span className="text-[10px] text-zinc-500 block leading-none mt-0.5">
                Multi-Platform Social Studio
              </span>
            </div>
          </a>

          <div className="flex items-center gap-2">
            <a
              href="/terms"
              onClick={(e) => handleLinkClick(e, '/terms')}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-colors ${
                isTerms
                  ? 'bg-white text-[#09090B]'
                  : 'text-zinc-400 hover:text-white hover:bg-[#15151C]'
              }`}
            >
              Terms of Service
            </a>
            <a
              href="/privacy"
              onClick={(e) => handleLinkClick(e, '/privacy')}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-colors ${
                !isTerms
                  ? 'bg-white text-[#09090B]'
                  : 'text-zinc-400 hover:text-white hover:bg-[#15151C]'
              }`}
            >
              Privacy Policy
            </a>
            <a
              href="/"
              onClick={(e) => handleLinkClick(e, '/')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#16161D] hover:bg-[#22222C] border border-[#282834] text-xs font-bold text-zinc-200"
            >
              <ArrowLeft className="w-3.5 h-3.5" /> Sign In
            </a>
          </div>
        </div>
      </header>

      {/* Main Legal Document Card */}
      <main className="flex-1 max-w-4xl w-full mx-auto px-5 py-10">
        <article className="rounded-[26px] bg-[#111115] border border-[#23232C] p-7 sm:p-10 space-y-8 shadow-2xl">
          <div className="space-y-3 pb-6 border-b border-[#1F1F28]">
            <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#EE4216]/15 border border-[#EE4216]/35 text-[#FF7652] text-[11px] font-bold uppercase tracking-wider">
              {isTerms ? (
                <>
                  <FileText className="w-3.5 h-3.5" /> Legal · Terms of Service
                </>
              ) : (
                <>
                  <Shield className="w-3.5 h-3.5" /> Legal · Privacy Policy
                </>
              )}
            </span>
            <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-white">
              {isTerms ? 'Terms of Service' : 'Privacy Policy'}
            </h1>
            <p className="text-xs text-zinc-400">
              Service: <strong className="text-zinc-200">Rupa by ENCIF</strong> (
              <span className="font-mono text-zinc-300">rupa.encif.com</span>) · Effective Date:
              15 December 2026
            </p>
          </div>

          {isTerms ? <TermsContent /> : <PrivacyContent />}

          <footer className="pt-6 border-t border-[#1F1F28] flex flex-wrap items-center justify-between gap-3 text-xs text-zinc-400">
            <span>© {new Date().getFullYear()} ENCIF. All rights reserved.</span>
            <div className="flex items-center gap-4">
              <a
                href="/terms"
                onClick={(e) => handleLinkClick(e, '/terms')}
                className="hover:text-white underline-offset-4 hover:underline"
              >
                Terms of Service
              </a>
              <a
                href="/privacy"
                onClick={(e) => handleLinkClick(e, '/privacy')}
                className="hover:text-white underline-offset-4 hover:underline"
              >
                Privacy Policy
              </a>
              <a
                href="/"
                onClick={(e) => handleLinkClick(e, '/')}
                className="hover:text-white underline-offset-4 hover:underline"
              >
                Return to Rupa
              </a>
            </div>
          </footer>
        </article>
      </main>
    </div>
  );
};

const TermsContent: React.FC = () => (
  <div className="space-y-6 text-sm text-zinc-300 leading-relaxed">
    <section className="space-y-2">
      <h2 className="text-base font-bold text-white">1. Scope and Acceptance</h2>
      <p>
        These Terms of Service govern access to and use of <strong>Rupa by ENCIF</strong> (
        <span className="font-mono text-zinc-200">rupa.encif.com</span>), a multi-platform social
        media planning, approval, and publishing workspace operated by <strong>ENCIF</strong>. By
        accepting an invitation or signing in to Rupa, you agree to these Terms on behalf of
        yourself and the client organisation you represent.
      </p>
    </section>

    <section className="space-y-2">
      <h2 className="text-base font-bold text-white">2. Invite-Only Access and Roles</h2>
      <p>
        Access to Rupa is granted strictly by invitation issued by an authorised ENCIF
        administrator. Users are assigned workspace-scoped roles (ENCIF Admin, Account Manager, or
        Client Reviewer). You are responsible for safeguarding your login credentials and must not
        share sessions or attempt to access workspaces or media outside your assigned permissions.
      </p>
    </section>

    <section className="space-y-2">
      <h2 className="text-base font-bold text-white">
        3. Editorial Approval and Publishing Controls
      </h2>
      <p>
        Rupa enforces versioned ENCIF final approval before scheduled content is queued for
        automated publishing or marked ready for manual handoff. Any edit to approved copy or
        attached media revokes the existing approval and cancels pending queue jobs until fresh
        approval is granted. Automated publishing is disabled by default for connected social
        accounts until explicitly enabled by an ENCIF administrator.
      </p>
    </section>

    <section className="space-y-2">
      <h2 className="text-base font-bold text-white">4. Connected Third-Party Platforms</h2>
      <p>
        Rupa integrates with official third-party social network APIs — including LinkedIn,
        Instagram, Facebook, TikTok, and additional catalog channels via manual handoff or verified
        connections. Your use of those connected accounts remains subject to each platform’s own
        terms, developer policies, and community guidelines. ENCIF is not liable for third-party API
        outages, rate limits, scope changes, or platform-side moderation decisions.
      </p>
    </section>

    <section className="space-y-2">
      <h2 className="text-base font-bold text-white">5. Client Content and Intellectual Property</h2>
      <p>
        Clients retain ownership of all brand media, copy, and assets uploaded into their workspace
        Content Bank. By uploading material to Rupa, you warrant that you hold all necessary rights
        and commercial licences (including music/audio clearances for short-form video) and grant
        ENCIF a limited licence to store, adapt, and publish that content solely to deliver your
        agreed service package.
      </p>
    </section>

    <section className="space-y-2">
      <h2 className="text-base font-bold text-white">6. Service Plans and Availability</h2>
      <p>
        Workspace deliverables, monthly post allowances, and channel configurations follow your
        active ENCIF service agreement (including Rupa Core and Rupa Multi-Channel Studio tiers).
        We aim for high availability and maintain durable queue retry and reconciliation safeguards,
        but do not guarantee uninterrupted operation of external networks.
      </p>
    </section>

    <section className="space-y-2">
      <h2 className="text-base font-bold text-white">7. Suspension, Termination and Contact</h2>
      <p>
        ENCIF may suspend or revoke user access or connected account tokens where required to
        protect workspace security, comply with platform rules, or upon conclusion of a client
        engagement. For legal or account enquiries regarding Rupa, contact ENCIF at{' '}
        <a
          href="mailto:legal@encif.com"
          className="text-[#FF7652] hover:underline font-medium"
        >
          legal@encif.com
        </a>
        . These Terms are governed by the laws of England and Wales.
      </p>
    </section>
  </div>
);

const PrivacyContent: React.FC = () => (
  <div className="space-y-6 text-sm text-zinc-300 leading-relaxed">
    <section className="space-y-2">
      <h2 className="text-base font-bold text-white">1. Who We Are</h2>
      <p>
        This Privacy Policy explains how <strong>ENCIF</strong> collects, stores, and protects
        personal data and connected social account data when you use <strong>Rupa by ENCIF</strong>{' '}
        (<span className="font-mono text-zinc-200">rupa.encif.com</span>).
      </p>
    </section>

    <section className="space-y-2">
      <h2 className="text-base font-bold text-white">2. Information We Collect</h2>
      <ul className="list-disc pl-5 space-y-1.5 text-zinc-300">
        <li>
          <strong className="text-white">Account & Access Data:</strong> Name, work email address,
          salted password hash, assigned workspace role, invitation metadata, and secure session
          identifiers.
        </li>
        <li>
          <strong className="text-white">Connected Social Account Data:</strong> When an authorised
          administrator connects a third-party network (such as LinkedIn, Facebook, Instagram, or
          TikTok) and explicitly confirms the destination, we store the verified account identifier,
          display name, handle, granted OAuth scopes, token expiry, and server-side encrypted OAuth
          tokens.
        </li>
        <li>
          <strong className="text-white">Workspace Content & Audit Logs:</strong> Campaign briefs,
          channel drafts, approval history, review comments, uploaded media files, publishing job
          status records, and synced post performance snapshots.
        </li>
      </ul>
    </section>

    <section className="space-y-2">
      <h2 className="text-base font-bold text-white">3. How We Use Your Data</h2>
      <p>
        We process workspace and connected-account data strictly to provide social media planning,
        editorial approval, authorised publishing, manual handoff, and cross-platform reporting for
        the specific client workspace to which you belong. We never sell personal data or connected
        social account data, and we do not use client content to train external advertising models.
      </p>
    </section>

    <section className="space-y-2">
      <h2 className="text-base font-bold text-white">4. Security and Token Protection</h2>
      <p>
        Rupa enforces workspace-level role-based access control on every API read, write, and media
        download. Sessions use HttpOnly cookies with CSRF protection. Provider OAuth access and
        refresh tokens are encrypted at rest on the server using AES-256-GCM and are never exposed
        to browser storage, client-side JavaScript bundles, or application logs.
      </p>
    </section>

    <section className="space-y-2">
      <h2 className="text-base font-bold text-white">5. Third-Party Platform Integrations</h2>
      <p>
        When you connect LinkedIn, Instagram, Facebook, TikTok, or another supported network, Rupa
        communicates with that provider’s official API solely within the scopes you authorise. You
        can disconnect an account inside Rupa’s Channels page at any time (which immediately deletes
        stored tokens from our database) and revoke app access directly in your LinkedIn, Meta, or
        TikTok account settings.
      </p>
    </section>

    <section className="space-y-2">
      <h2 className="text-base font-bold text-white">6. Data Retention and Deletion</h2>
      <p>
        We retain workspace records and uploaded media for the duration of your active ENCIF client
        engagement and for up to 90 days after offboarding (unless a shorter deletion request or
        statutory obligation applies). OAuth tokens are deleted immediately upon disconnecting a
        channel or revoking access.
      </p>
    </section>

    <section className="space-y-2">
      <h2 className="text-base font-bold text-white">7. Your Privacy Rights and Contact</h2>
      <p>
        Under UK GDPR and applicable data protection laws, you may request access to, correction
        of, export of, or deletion of your personal data, or object to specific processing. To
        submit a privacy or data-deletion request, email{' '}
        <a
          href="mailto:privacy@encif.com"
          className="text-[#FF7652] hover:underline font-medium"
        >
          privacy@encif.com
        </a>
        .
      </p>
    </section>
  </div>
);
