import type { Metadata } from 'next'
import Link from 'next/link'
import type { ReactNode } from 'react'
import { socialMetadata } from '@/lib/seo/social'

export const metadata: Metadata = {
  title: 'FAQ',
  description:
    'Answers to common questions about mp3tom4b: what M4B is, why it is private, supported file types, file size limits, browser support, offline use.',
  alternates: { canonical: '/faq' },
  ...socialMetadata('/faq', 'mp3tom4b FAQ', 'Answers to common questions about mp3tom4b: what M4B is, why it is private, supported file types, file size limits, browser support, offline use.'),
}

const FAQS: { q: string; a: string; aNode?: ReactNode }[] = [
  {
    q: 'What is an M4B file?',
    a: 'M4B is an audio container based on MP4 that supports embedded chapter markers, cover art, and bookmarking. Apple Books, Plex, and most modern audiobook players treat M4B files as audiobooks rather than music, so they remember playback position and group correctly in your library.',
  },
  {
    q: 'Why convert MP3 to M4B?',
    a: 'A folder of MP3s is fine for music but a poor fit for long-form audiobook listening: no chapters, no resume position, scattered across your library. A single M4B with chapters acts like one tagged audiobook entry, with proper position memory and chapter navigation.',
  },
  {
    q: 'Is this really private? Are my files uploaded?',
    a: 'The entire conversion runs locally in your browser using a WebAssembly build of FFmpeg. You can confirm this by opening your browser\'s network tab while converting: there are no audio uploads. The source code is published on GitHub so you can audit it. On top of that, the site\'s Content Security Policy tells your browser to block any connection except to this site (and, only for the optional metadata lookup, to iTunes and Open Library), so an upload couldn\'t happen even by mistake.',
  },
  {
    q: 'Which audio file types are supported?',
    a: 'MP3, M4A, AAC, WAV, AIFF, FLAC, OGG and Opus, and also WMA, WebM and MKA audio, MPEG layer II (.mp2), and the sound of an MP4 video, such as a recorded lecture. Mixed formats in a single audiobook are fine, because each file is re-encoded to AAC at the bitrate you choose before being joined. Audiobooks with DRM, such as Audible\'s .aax files or .m4p files from the iTunes Store, can\'t be opened by any converter.',
  },
  {
    q: 'How do I get the M4B into Apple Books or onto my phone?',
    a: 'On a Mac, drag the file into the Books app; it shows up under Audiobooks. For an iPhone or iPad, connect it to your Mac, select it in Finder and sync the book on the Audiobooks tab (on Windows, use iTunes), or save the file to the Files app and open it in a free player such as BookPlayer. On Android, copy the file to your phone and open it in an audiobook app such as Voice or Smart AudioBook Player. For Audiobookshelf and other audiobook servers, put it in your audiobooks folder, one folder per book, and scan the library. On any computer, the M4B player on this site plays it in your browser, chapters included. The guides M4B on iPhone and M4B on Android go through it step by step.',
    aNode: (
      <>
        On a Mac, drag the file into the Books app; it shows up under Audiobooks. For an iPhone or iPad, connect it
        to your Mac, select it in Finder and sync the book on the Audiobooks tab (on Windows, use iTunes), or save the
        file to the Files app and open it in a free player such as BookPlayer. On Android, copy the file to your phone
        and open it in an audiobook app such as Voice or Smart AudioBook Player. For Audiobookshelf and other
        audiobook servers, put it in your audiobooks folder, one folder per book, and scan the library. On any
        computer, the{' '}
        <Link href="/m4b-player" className="text-accent-700 underline hover:text-accent-800 dark:text-accent-400">
          M4B player
        </Link>{' '}
        plays it in your browser, chapters included. Step by step:{' '}
        <Link href="/m4b-on-iphone" className="text-accent-700 underline hover:text-accent-800 dark:text-accent-400">
          M4B on iPhone
        </Link>{' '}
        and{' '}
        <Link href="/m4b-on-android" className="text-accent-700 underline hover:text-accent-800 dark:text-accent-400">
          M4B on Android
        </Link>
        .
      </>
    ),
  },
  {
    q: 'My audiobook is one long MP3. Can it get chapters?',
    a: 'Yes. If the file has chapters inside, the converter keeps them. If not, it makes one chapter per file, so for one long file use Add chapters (mp3tom4b.com/add-chapters-to-mp3): put chapters at the pauses in the narration, split it every few minutes, or type the times, and it makes the M4B. If you drop a single long file on the homepage, it offers to take it there with what you have filled in.',
    aNode: (
      <>
        Yes. If the file has chapters inside, the converter keeps them. If not, it makes one chapter per file,
        so for one long file use{' '}
        <Link href="/add-chapters-to-mp3" className="text-accent-700 underline hover:text-accent-800 dark:text-accent-400">
          Add chapters
        </Link>
        : put chapters at the pauses in the narration, split it every few minutes, or type the times, and it
        makes the M4B. If you drop a single long file on the homepage, it offers to take it there with what you
        have filled in.
      </>
    ),
  },
  {
    q: 'My files already have chapters. Are those kept?',
    a: 'Yes, from MP3, M4A, OGG, Opus and FLAC files, such as podcast episodes with chapter marks or a whole book in one file. The file list says how many chapters a file has, and opens to show and rename them. If you would rather have one chapter per file, pick that above the list; you can still switch after converting, without encoding again.',
  },
  {
    q: 'Can I use a .cue file for the chapters?',
    a: 'Yes, for one long file. Drop the audio file together with its cue sheet and the converter offers to open Add chapters with the cue sheet\'s tracks as chapters, with their exact times and titles. Cue sheets that span several files, one per CD, aren\'t supported yet; those files each become a chapter anyway.',
  },
  {
    q: 'Can I drop a ZIP file?',
    a: 'Yes. Drop the ZIP as you downloaded it, from Google Drive, Dropbox, LibriVox or elsewhere, and the audio files inside are unpacked right in your browser, in folder and name order, with a cover image if there is one. Google Drive splits big downloads into several ZIPs; drop them all at once. The merge tool takes ZIPs of M4B files the same way. Unpacking happens on your device, so nothing is uploaded for this either. For LibriVox books, see LibriVox to M4B.',
    aNode: (
      <>
        Yes. Drop the ZIP as you downloaded it, from Google Drive, Dropbox, LibriVox or elsewhere, and the audio files
        inside are unpacked right in your browser, in folder and name order, with a cover image if there is one. Google
        Drive splits big downloads into several ZIPs; drop them all at once. The merge tool takes ZIPs of M4B files the
        same way. Unpacking happens on your device, so nothing is uploaded for this either. For LibriVox books, see{' '}
        <Link href="/librivox-to-m4b" className="text-accent-700 underline hover:text-accent-800 dark:text-accent-400">
          LibriVox to M4B
        </Link>
        .
      </>
    ),
  },
  {
    q: 'Are there file size limits?',
    a: 'There are no artificial limits, only what your browser can hold in memory. When you convert to M4B, your source files are read from your disk as they are needed, so their size hardly matters. What counts is the finished audiobook: putting it together takes two to three times its size in memory. At 64 kbps an hour of audio is about 29 MB, so a 20-hour book (about 580 MB) needs around 1.5 GB, which desktop browsers handle. At 128 kbps the same book needs about twice as much.',
  },
  {
    q: 'Is there a limit to how long an audiobook can be?',
    a: 'Yes, about 90 hours. Above that, a browser can\'t put the M4B together, at any bitrate and however much memory your computer has, and the tools warn you before you start. Below that, your computer\'s memory decides: the longer the book, the more memory it takes, in every tool. A typical audiobook of 10 to 20 hours is no problem on a desktop or laptop. A book of 25 hours or more can take a few gigabytes, which a laptop with little free memory may not have. For a book that long, close other tabs and programs first, or restart the browser. A new book from audio files can also be converted in two parts.',
  },
  {
    q: 'What if my browser runs out of memory?',
    a: 'Close other tabs and apps, then try again. If converting audio files still fails, choose 64 kbps (half the memory of 128 kbps, and the usual bitrate for spoken word), use a desktop browser rather than a phone or tablet, or convert the book in two parts. How many files you drop in makes no difference; only the length of the book and the bitrate do. Compressing, merging, editing and adding chapters work on the whole book at once, so there the length counts and a lower bitrate hardly helps: close other tabs and programs, or restart the browser, and try again.',
  },
  {
    q: 'Which browsers are supported?',
    a: 'Recent versions of Chrome, Edge, Firefox, Safari, Brave, and Arc on desktop. Mobile Safari and Chrome on tablets work for short jobs. On phones, conversion is technically possible but slow; a desktop browser is recommended for anything beyond an hour of audio.',
  },
  {
    q: 'What happens if I close the tab during conversion?',
    a: 'The conversion stops and any progress is lost. There is nothing on a server to resume from, because no server is involved. Just keep the tab open until the download appears. You can use other tabs or apps in the meantime.',
  },
  {
    q: 'Can I use this offline?',
    a: 'Largely, yes. The conversion itself never contacts a server — it all runs on your device. After the first load your browser caches the app and the FFmpeg WebAssembly core, so repeat visits and conversions usually work without a connection. This relies on the browser cache rather than a full offline install, so treat it as best-effort rather than guaranteed.',
  },
  {
    q: 'Why is the narrator missing from online lookup results?',
    a: 'The two public sources the lookup asks, iTunes and Open Library, don\'t list narrators. So picking a result fills in the title, author, year and description (and the cover, if you want it), and leaves the narrator as you typed it. Type the narrator in yourself.',
  },
  {
    q: 'Why isn\'t my M4B exactly the bitrate I picked?',
    a: 'There are three reasons. If your files are AAC already (.m4a) at about the bitrate you picked or below it, they\'re joined as they are, without re-encoding: much faster, and nothing is lost. The M4B then keeps their bitrate, for example 48 or 70 kbps when you picked 64, and the tool says so before and after converting. When it does encode, the AAC encoder aims at an average: it spends more on busy passages and less on quiet ones, so the result lands a few kbps over or under (64 kbps usually comes out at about 65). Pauses of total digital silence, which many audiobooks have after noise removal, cost it almost nothing, so a book with a lot of them comes out 10 to 20% lower, for example 55 kbps when you picked 64. The speech still gets the full bitrate; the file is just smaller. And audio with a low sample rate can\'t use a high bitrate: at 22 kHz the encoder tops out at about 100 kbps, so 128 kbps gives about 90 to 100. The tool says this before you convert, with the size the M4B will really be.',
  },
  {
    q: 'Should my audiobook be mono or stereo?',
    a: 'Mono, if one person reads it. In stereo, two channels share the bitrate; in mono, the voice gets all of it. At 64 kbps a stereo M4B keeps high tones up to about 12 kHz and a mono one up to about 17 kHz, and at 48 kbps that\'s 8 against 16 kHz. The file is about the same size either way. From 96 kbps up, stereo has room enough too. Keep stereo for a full-cast recording, or a book with music and sound effects, where left and right really differ. For files with two channels, the converter, the compressor and Add chapters have a "Mono" option under the bitrate. It\'s off until you tick it.',
  },
  {
    q: 'Is mp3tom4b really free?',
    a: 'Yes. It\'s free forever, no ads, no account required, no file size limits beyond what your browser can handle. The tool has no paid tier. If it\'s saved you time and you\'d like to support the hosting costs, you can optionally buy me a coffee, but it\'s never required and the tool works identically either way.',
    aNode: (
      <>
        Yes. It&apos;s free forever, no ads, no account required, no file size limits beyond what your browser can handle. The tool has no paid tier. If it&apos;s saved you time and you&apos;d like to support the hosting costs, you can optionally{' '}
        <a
          href="https://buymeacoffee.com/mp3tom4b"
          target="_blank"
          rel="noopener noreferrer"
          className="underline underline-offset-2 hover:text-zinc-900 dark:hover:text-zinc-100"
        >
          buy me a coffee
        </a>
        , but it&apos;s never required and the tool works identically either way.
      </>
    ),
  },
]

export default function FaqPage() {
  const faqLd = {
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    mainEntity: FAQS.map((item) => ({
      '@type': 'Question',
      name: item.q,
      acceptedAnswer: { '@type': 'Answer', text: item.a },
    })),
  }

  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(faqLd) }}
      />
      <article className="mx-auto max-w-3xl px-4 py-12 text-zinc-700 dark:text-zinc-300">
        <h1 className="text-3xl font-bold text-zinc-900 dark:text-zinc-50">Frequently asked questions</h1>
        <dl className="mt-8 space-y-6">
          {FAQS.map(({ q, a, aNode }) => (
            <div key={q} className="rounded-lg border border-zinc-200 bg-white p-5 dark:border-zinc-800 dark:bg-zinc-900">
              <dt className="text-base font-semibold text-zinc-900 dark:text-zinc-100">{q}</dt>
              <dd className="mt-2 text-sm leading-relaxed">{aNode ?? a}</dd>
            </div>
          ))}
        </dl>
      </article>
    </>
  )
}
