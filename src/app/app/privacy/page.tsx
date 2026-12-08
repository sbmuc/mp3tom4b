import type { Metadata } from 'next'
import Link from 'next/link'
import { socialMetadata } from '@/lib/seo/social'

const description =
  'The mp3tom4b app for iPhone and iPad collects nothing about you. Your books stay on your device; it goes online only for a lookup you start.'

export const metadata: Metadata = {
  title: 'Privacy Policy for the App',
  description,
  alternates: { canonical: '/app/privacy' },
  // Not in search results until the app is in the App Store; App Review opens it by its address.
  robots: { index: false, follow: true },
  ...socialMetadata('/app/privacy', 'mp3tom4b app Privacy Policy', description),
}

const h2 = 'mt-8 text-xl font-semibold text-zinc-900 dark:text-zinc-100'
const link = 'text-accent-700 underline hover:text-accent-800 dark:text-accent-400'

export default function AppPrivacyPage() {
  return (
    <article className="mx-auto max-w-3xl px-4 py-12 text-zinc-700 dark:text-zinc-300">
      <h1 className="text-3xl font-bold text-zinc-900 dark:text-zinc-50">
        Privacy Policy for the mp3tom4b app
      </h1>
      <p className="mt-2 text-sm text-zinc-500 dark:text-zinc-400">
        For mp3tom4b on iPhone and iPad. Last updated: 8 December 2026
      </p>

      <p className="mt-6 text-lg">
        The app collects nothing about you. There is no account, no advertising, no analytics and
        no tracking, and it contains no code from other companies. Your books stay on your device.
      </p>

      <h2 className={h2}>Your books</h2>
      <p className="mt-2">
        Listening, and making, splitting, compressing and editing a book, all happen on your iPhone
        or iPad. Your audio files, covers and the details you type are never uploaded. The books you
        add are kept in the app&apos;s own folder on your device, which you can open in the Files app
        (On My iPhone, mp3tom4b). Your place in each book, your bookmarks and your settings are kept
        on the device too, and go nowhere.
      </p>

      <h2 className={h2}>When the app goes online</h2>
      <p className="mt-2">
        Only when you ask it to. Look Up Details sends the title, author and narrator in its search
        fields to Apple&apos;s iTunes Search (in your region&apos;s store, and the US store) and,
        when that finds nothing, to Open Library (openlibrary.org), to find the book&apos;s details;
        the covers it shows come from Apple&apos;s servers. These services are outside the EU,
        including in the United States. Your audio files are never part of a lookup. Links in the
        app, such as to this page, open in Safari.
      </p>

      <h2 className={h2}>Buying the full version</h2>
      <p className="mt-2">
        The full version is bought through the App Store, and redeeming a code works the same way.
        Apple handles the payment; the app only learns whether the full version is unlocked on your
        Apple Account. We don&apos;t receive your name or your payment details.
      </p>

      <h2 className={h2}>Siri, Shortcuts and widgets</h2>
      <p className="mt-2">
        So that you can name a book to Siri and in Shortcuts, the app tells your device the titles
        of your books. What you ask Siri is handled by Apple, under Apple&apos;s privacy policy. The
        widgets show the book you&apos;re listening to from a file the app shares with them on your
        device.
      </p>

      <h2 className={h2}>Crash reports</h2>
      <p className="mt-2">
        The app itself sends none. If you chose in your device&apos;s settings to share analytics
        with app developers, Apple may pass on anonymous crash reports and usage figures for the
        app.
      </p>

      <h2 className={h2}>Test versions</h2>
      <p className="mt-2">
        A test version, from TestFlight, keeps a log of what the app did, with the names of your
        books in it, on your device only. It goes nowhere unless you share it from Settings. Feedback
        and screenshots you send through TestFlight reach us through Apple.
      </p>

      <h2 className={h2}>Changes</h2>
      <p className="mt-2">
        If the app ever does anything else with your data, this page says so first, and the date at
        the top changes.
      </p>

      <h2 className={h2}>Contact</h2>
      <p className="mt-2">
        Operator: Burcevski ICT (KvK 74404172), Amersfoort, the Netherlands.
        <br />
        Questions:{' '}
        <Link href="/app/support#contact" className={link}>
          see Support
        </Link>
        .
      </p>

      <p className="mt-10 text-sm text-zinc-500 dark:text-zinc-400">
        See also: <Link href="/app/support" className="underline">Support for the app</Link> ·{' '}
        <Link href="/privacy" className="underline">Privacy Policy for this website</Link>
      </p>
    </article>
  )
}
