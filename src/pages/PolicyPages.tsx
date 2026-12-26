import { useEffect, type ReactNode } from 'react';
import { Link } from 'react-router-dom';

const EFFECTIVE_DATE = '5 December 2026';
const PRIVACY_CONTACT = 'vparun.work@gmail.com';

function PolicyDocument({ title, children }: { title: string; children: ReactNode }) {
  useEffect(() => {
    const previousTitle = document.title;
    document.title = `Oroquill | ${title}`;
    return () => {
      document.title = previousTitle;
    };
  }, [title]);

  return (
    <main className="policy-document">
      <article>
        <header>
          <h1>Oroquill legal information</h1>
          <h2 className="text-fg mt-1 text-2xl font-bold tracking-tight">{title}</h2>
          <p className="text-subtle mt-2 text-sm">Effective date: {EFFECTIVE_DATE}</p>
        </header>
        <div className="policy-body">{children}</div>
        <p className="policy-disclaimer">
          These documents are not legal advice. They should be reviewed by a qualified legal
          professional for the applicable jurisdictions.
        </p>
        <footer className="border-border flex flex-wrap gap-5 border-t pt-4 text-xs">
          <Link className="text-muted hover:text-fg underline underline-offset-2" to="/privacy">
            Privacy Policy
          </Link>
          <Link className="text-muted hover:text-fg underline underline-offset-2" to="/terms">
            Terms of Service
          </Link>
          <Link className="text-muted hover:text-fg underline underline-offset-2" to="/">
            Back to Oroquill
          </Link>
        </footer>
      </article>
    </main>
  );
}

function PolicySection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section aria-labelledby={title.toLowerCase().replace(/ /g, '-')}>
      <h3
        id={title.toLowerCase().replace(/ /g, '-')}
        className="text-fg mb-2 text-base font-semibold"
      >
        {title}
      </h3>
      <div className="space-y-3">{children}</div>
    </section>
  );
}

export function PrivacyPolicyPage() {
  return (
    <PolicyDocument title="Privacy Policy">
      <p>
        Oroquill is a local-first study planner, and an account is required to access its workspace.
        Local-first describes how the application stores and handles your data; it does not mean
        that anonymous or guest access is available. This notice explains what the application
        stores in your browser and what is sent to third-party services when you sign in.
      </p>

      <PolicySection title="Who operates Oroquill">
        <p>
          Oroquill is operated by Arun V P, an individual developer. Oroquill is not presented as a
          registered company.
        </p>
        <p>
          Oroquill is intended for users worldwide. Privacy and data-protection laws where you live
          or use the service may also apply. For privacy questions or requests, contact{' '}
          <a
            className="text-accent underline underline-offset-2"
            href={`mailto:${PRIVACY_CONTACT}`}
          >
            {PRIVACY_CONTACT}
          </a>
          . A request does not guarantee deletion where the application does not implement the
          relevant deletion capability.
        </p>
      </PolicySection>

      <PolicySection title="Local-first storage and profiles">
        <p>
          Oroquill stores planner records and settings locally in this browser using localStorage.
          Each signed-in account has a separate profile. Attachments and up to six rotating recovery
          snapshots per account are stored in IndexedDB. Snapshots exclude Study Materials and
          attachments. Clear all data removes the current profile’s snapshots. Browser storage
          protection applies to this site and cannot prevent deliberate deletion. Storage is
          specific to the browser and site origin. Clearing site data or losing access to your
          device can make these records unavailable.
        </p>
        <p>
          Older unscoped Oroquill data remains in a separate local profile and can be imported into
          your signed-in profile from Settings. The app keeps a separate local profile for each
          Supabase user in the same browser. Signing out switches away from that profile; it does
          not delete local records. A normal sign-out ends the session on the current device only,
          and other signed-in devices remain active; the account menu also offers a &ldquo;log out
          of all devices&rdquo; action, which revokes those sessions. Oroquill does not encrypt
          these local records itself, so protect access to your device and browser profile.
        </p>
      </PolicySection>

      <PolicySection title="Authentication and information sent to Supabase">
        <p>
          Oroquill offers email-and-password sign-in and account creation through Supabase, and
          optional Google sign-in through Supabase&apos;s OAuth redirect flow. Creating an account
          with email sends your email address to Supabase Authentication, which may send a
          confirmation email according to the project&apos;s dashboard configuration. Signing in
          with email sends your email address and password directly to Supabase Authentication;
          Oroquill does not store your password. Choosing Continue with Google redirects you to
          Google to authenticate before returning to Oroquill through Supabase Authentication;
          Oroquill does not receive or store your Google password.
        </p>
        <p>
          The client is configured to persist and refresh the Supabase session and to detect an
          authentication callback in the URL. The application uses Supabase&apos;s email/password
          and Google OAuth flows for sign-in and new-account access; it does not provide
          passwordless email links or a password-reset flow. Whether new accounts are allowed, email
          confirmation requirements, password policy, Google provider setup, email content and
          delivery, and allowed redirect URLs depend on project settings that are not verifiable
          from this repository.
        </p>
      </PolicySection>

      <PolicySection title="Cloud record sync and device transfers">
        <p>
          Cloud record sync is disabled in v1. Signing in on another device does not transfer your
          planner records, settings, Study Materials metadata or attachments.
        </p>
        <p>
          Use manual ZIP export/import in Settings to back up your data or move it between devices.
          Choose Export backup in the original browser, then Import backup in the destination
          browser.
        </p>
      </PolicySection>

      <PolicySection title="Legacy data transfer and backups">
        <p>
          Oroquill does not provide anonymous or guest access. A browser may still contain unscoped
          local records created by an earlier version, before sign-in was required. After signing
          in, Settings can offer an explicit, confirmed import of those legacy records into the
          authenticated profile; existing account records win ID conflicts and the original legacy
          copy remains unchanged. Imported records stay in the local profile.
        </p>
        <p>
          A complete ZIP backup is created in your browser and downloaded for you to store. It
          contains local records, Study Materials metadata, and attachment files. Its SHA-256
          digests help detect changes to archive contents; they are integrity checks, not
          encryption. Older JSON backups contain records without attachment files. Merge keeps
          existing records with matching IDs. Replace overwrites the active local profile’s records
          and, for ZIP backups, its attachments. Keep exported files private and secure.
        </p>
      </PolicySection>

      <PolicySection title="Deletion and retention">
        <p>
          The Settings &quot;Clear all data&quot; action is a local-data control for the active
          profile. It attempts to remove local records and attachments and reports failures.
          Complete removal is not guaranteed. This action does not sign you out or clear
          Supabase&apos;s persisted authentication session.
        </p>
        <p>
          There is no user-facing account deletion option. Clearing local records or signing out
          leaves your Supabase account intact. Oroquill sets no expiration date for local records.
          Exported backups remain wherever you saved them until you remove them.
        </p>
      </PolicySection>

      <PolicySection title="Third-party services and tracking">
        <p>
          GitHub Pages hosts the application. Supabase Authentication handles account sign-in. These
          providers process information as needed to provide their services under their own terms
          and privacy documentation. Oroquill does not control their processing or retention.
        </p>
        <p>
          The repository contains no analytics, advertising, or tracking SDK integration. That
          describes the code reviewed for this notice; it is not a statement about provider or
          hosting logs, or configuration outside the repository. Google is also used as an
          authentication provider when you choose Google sign-in.
        </p>
      </PolicySection>
      <PolicySection title="Contact">
        <p>
          For privacy questions or requests, contact Arun V P at{' '}
          <a
            className="text-accent underline underline-offset-2"
            href={`mailto:${PRIVACY_CONTACT}`}
          >
            {PRIVACY_CONTACT}
          </a>
          .
        </p>
      </PolicySection>
    </PolicyDocument>
  );
}

export function TermsOfServicePage() {
  return (
    <PolicyDocument title="Terms of Service">
      <p>
        These terms describe use of the Oroquill study-planning application. Oroquill is intended
        for users worldwide, and local laws may also apply where you live or use it. By using
        Oroquill, you agree to use it lawfully and consistently with these terms.
      </p>
      <p>
        Oroquill is operated by Arun V P, an individual developer, and is not presented as a
        registered company. For questions about these terms, contact{' '}
        <a className="text-accent underline underline-offset-2" href={`mailto:${PRIVACY_CONTACT}`}>
          {PRIVACY_CONTACT}
        </a>
        .
      </p>

      <PolicySection title="Permitted use">
        <p>
          You may use Oroquill for lawful personal study planning, including managing your own
          tasks, timetable, notes, materials, and related study records. Do not use the application
          to break the law, interfere with its operation or services, attempt unauthorized access,
          or infringe another person&apos;s rights.
        </p>
      </PolicySection>

      <PolicySection title="Your content and responsibility">
        <p>
          You are responsible for the content you enter, import, share, or attach; for having the
          rights and permissions needed to use it; and for the accuracy and suitability of your
          records. Do not upload or store content you are not entitled to use. You are responsible
          for protecting access to your device, browser profile, account email, and exported
          backups.
        </p>
      </PolicySection>

      <PolicySection title="Accounts and authentication">
        <p>
          An Oroquill account and authenticated session are required to access the workspace.
          Oroquill offers email-and-password sign-in and account creation through Supabase, as well
          as optional Google sign-in through Supabase&apos;s OAuth redirect flow. The application
          does not provide passwordless email links or a password-reset flow. Whether new accounts
          are allowed and whether email confirmation is required depend on Supabase project settings
          that cannot be verified from this repository. Use only an account you are authorized to
          access, and protect access to your email or Google account and any password.
        </p>
        <p>
          Sign-out switches away from the authenticated local profile but does not delete local
          records or the Supabase account. The application currently has no account-deletion flow.
        </p>
      </PolicySection>

      <PolicySection title="Local storage and backups">
        <p>
          After sign-in, Oroquill stores records in your browser and attachment files in IndexedDB.
          Local-first storage is not anonymous access or a server backup. Local data may be lost
          when browser data is removed, a device or browser is changed, or storage is unavailable.
          You are responsible for exporting backups you need and for securing downloaded files. ZIP
          integrity checks do not encrypt a backup.
        </p>
        <p>
          The Settings &quot;Clear all data&quot; action attempts to clear Oroquill data from the
          active local profile, but does not guarantee complete removal of all local data. It does
          not sign you out or clear Supabase&apos;s persisted authentication session, close your
          account, or remove backups you have exported.
        </p>
      </PolicySection>

      <PolicySection title="Cloud record sync in v1">
        <p>
          Cloud record sync is disabled in Oroquill v1. After sign-in, records are stored in this
          browser in a profile isolated for that account, and attachments remain in that browser's
          IndexedDB profile.
        </p>
        <p>
          Use Settings to manually export a complete ZIP backup and import it on another device. ZIP
          backups—not cloud record sync—are the supported way to back up or move Oroquill data
          between devices.
        </p>
      </PolicySection>

      <PolicySection title="Third-party services">
        <p>
          GitHub Pages hosts the application. Supabase provides required authentication; Google
          provides authentication when you choose Google sign-in. These services are subject to
          their own terms, policies, and availability. Oroquill does not control third-party
          services or external sites you choose to open from your records.
        </p>
      </PolicySection>

      <PolicySection title="Availability and changes">
        <p>
          Oroquill is provided without a promise of uninterrupted availability, continued feature
          support, error-free operation, or preservation of data. The operator may update, suspend,
          or discontinue the application or these terms. Updated terms will be posted on this page
          with a revised date; continued use after an update is subject to applicable law.
        </p>
      </PolicySection>

      <PolicySection title="Disclaimer and liability">
        <p>
          To the extent permitted by applicable law, Oroquill is provided &quot;as is&quot; and
          &quot;as available&quot;, without warranties that cannot lawfully be excluded. To the
          extent permitted by law, the operator is not responsible for indirect or consequential
          loss, loss of data, or interruption arising from use of the application or third-party
          services. Nothing in these terms excludes liability or consumer rights that applicable law
          does not allow to be excluded or limited.
        </p>
      </PolicySection>

      <PolicySection title="Governing law">
        <p>
          These terms are intended to be governed by applicable Indian law, with Kerala, India as
          the intended jurisdiction, subject to any applicable mandatory laws, consumer protections,
          and rights that cannot be excluded. This clause is subject to legal review and does not
          displace laws that apply to users in other jurisdictions.
        </p>
      </PolicySection>
    </PolicyDocument>
  );
}
