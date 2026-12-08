import type { Metadata } from 'next'
import Link from 'next/link'
import { socialMetadata } from '@/lib/seo/social'

const description =
  'Help for the mp3tom4b app on iPhone and iPad: getting books in, making an M4B, the full version, the formats it reads, and how to reach us.'

export const metadata: Metadata = {
  title: 'Support for the App',
  description,
  alternates: { canonical: '/app/support' },
  // Not in search results until the app is in the App Store; App Review opens it by its address.
  robots: { index: false, follow: true },
  ...socialMetadata('/app/support', 'mp3tom4b app Support', description),
}

const h2 = 'mt-10 text-xl font-semibold text-zinc-900 dark:text-zinc-100'
const link = 'text-accent-700 underline hover:text-accent-800 dark:text-accent-400'

export default function AppSupportPage() {
  return (
    <article className="mx-auto max-w-3xl px-4 py-12 text-zinc-700 dark:text-zinc-300">
      <h1 className="text-3xl font-bold text-zinc-900 dark:text-zinc-50">
        Support for the mp3tom4b app
      </h1>
      <p className="mt-4 text-lg">
        The mp3tom4b app turns audio files into chaptered M4B audiobooks on your iPhone or iPad, and
        plays them. Answers to common questions are below. If yours isn&apos;t there,{' '}
        <a href="#contact" className={link}>
          write to us
        </a>
        .
      </p>

      <h2 className={h2}>Getting books in</h2>
      <ul className="mt-2 list-disc space-y-1 pl-6">
        <li>
          In the library, tap <strong>+</strong>, then <strong>Add Files</strong> (audio files or a
          ZIP) or <strong>Add a Folder</strong>, from the Files app, iCloud Drive included. A folder
          of files plays as one book.
        </li>
        <li>
          From another app, AirDrop or a download, choose <strong>mp3tom4b</strong> in the share
          sheet or under Open In. On an iPad you can also drag files or a folder onto the app.
        </li>
        <li>
          Your books are ordinary files in the app&apos;s folder, which the Files app shows under On
          My iPhone (or On My iPad), mp3tom4b. You can copy, move and back them up there.
        </li>
      </ul>
      <p className="mt-2">
        <strong>Deleting the app deletes that folder, with your books in it.</strong> Copy the books
        you want to keep to another place in the Files app first.
      </p>

      <h2 className={h2}>Making an M4B</h2>
      <ul className="mt-2 list-disc space-y-1 pl-6">
        <li>
          On the <strong>Make</strong> tab, add audio files or a folder, check the details, cover and
          chapters, and tap Make. Each file becomes a chapter, or keeps the chapters it has.
        </li>
        <li>
          One long file? <strong>Find Chapters</strong> places chapters at its pauses, evenly, or by
          hand, and you can listen where each one starts. A file picked with its .cue sheet gets the
          cue sheet&apos;s chapters.
        </li>
        <li>
          Making a long book takes a few minutes. When iOS allows it, it carries on after you leave
          the app, with iOS showing the progress; otherwise the app asks you to keep it open.
          Making a book needs free space for about twice its size.
        </li>
        <li>
          A book in the library can also be split into chapters, compressed, converted to MP3, or
          have its chapters and details edited: tap ⋯ on the book.
        </li>
      </ul>

      <h2 className={h2}>The full version</h2>
      <p className="mt-2">
        Listening is free, and so is making, splitting, compressing or editing a book of up to 30
        minutes. For a longer book, the full version is one purchase in the app, with no
        subscription. Until then, <strong>Make the First 30 Minutes</strong> makes a free preview of
        a longer book.
      </p>
      <p className="mt-2">
        Bought it before, or on another device with the same Apple Account? In the app, go to
        Settings and tap <strong>Restore Purchase</strong>. A code you were given goes in under{' '}
        <strong>Redeem a Code</strong> in Settings. Refunds go through Apple, at{' '}
        <a href="https://reportaproblem.apple.com" target="_blank" rel="noopener noreferrer" className={link}>
          reportaproblem.apple.com
        </a>
        .
      </p>

      <h2 className={h2}>The files it reads</h2>
      <p className="mt-2">
        MP3, M4B, M4A and AAC, FLAC, WAV, AIFF, ALAC, CAF and Ogg Opus, single files or folders, and
        ZIP files with audio in them. Books of any length work.
      </p>
      <ul className="mt-2 list-disc space-y-1 pl-6">
        <li>
          Copy-protected books, such as Audible&apos;s (.aa, .aax) and those bought in the iTunes
          Store, can only be opened by the store&apos;s own app. The app says so instead of trying.
        </li>
        <li>
          Some formats can&apos;t be decoded by iOS, such as Ogg Vorbis and MP2 on iOS 26. The app
          names those files; the{' '}
          <Link href="/" className={link}>
            mp3tom4b website
          </Link>{' '}
          converts them, in your browser.
        </li>
      </ul>

      <h2 className={h2}>Something went wrong</h2>
      <p className="mt-2">
        Tell us what you did, which file or book it was about, and which device and iOS version you
        use (Settings, General, About). In a test version from TestFlight, add the test log:
        Settings, Test Log, Share.
      </p>

      <h2 id="contact" className={h2}>
        Contact
      </h2>
      <p className="mt-2">
        The app is made by the maker of mp3tom4b.com. The ways to reach us are on the{' '}
        <Link href="/about" className={link}>
          About page
        </Link>
        : email, or an issue on GitHub. We read everything, and answer in English or Dutch.
      </p>

      <p className="mt-10 text-sm text-zinc-500 dark:text-zinc-400">
        See also: <Link href="/app/privacy" className="underline">Privacy Policy for the app</Link> ·{' '}
        <Link href="/faq" className="underline">FAQ about M4B</Link>
      </p>
    </article>
  )
}
