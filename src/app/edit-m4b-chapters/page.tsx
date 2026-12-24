import type { Metadata } from 'next'
import M4bEditor from '@/components/M4bEditor'
import { ToolLinks } from '@/components/RelatedLinks'
import { socialMetadata } from '@/lib/seo/social'

export const metadata: Metadata = {
  title: 'M4B Editor: Edit Chapters, Tags & Cover Online',
  description:
    'Edit M4B files in your browser: rename, add, or re-time chapters, fix title, author, and narrator tags, and change the cover. No upload, no re-encode.',
  alternates: { canonical: '/edit-m4b-chapters' },
  ...socialMetadata(
    '/edit-m4b-chapters',
    'M4B Editor Online: Chapters, Tags & Cover. Free, No Upload',
    'Fix chapters, tags, and cover art on an M4B audiobook, right in your browser. Runs entirely client-side via WebAssembly; the audio is copied, never re-encoded.',
  ),
}

const softwareApplicationLd = {
  '@context': 'https://schema.org',
  '@type': 'SoftwareApplication',
  name: 'mp3tom4b: M4B Editor',
  description:
    'Free browser-based tool to edit chapters, metadata, and cover art in an M4B audiobook without re-encoding. Runs entirely client-side; no files are uploaded.',
  applicationCategory: 'MultimediaApplication',
  operatingSystem: 'Any (modern web browser)',
  url: 'https://www.mp3tom4b.com/edit-m4b-chapters',
  offers: { '@type': 'Offer', price: '0', priceCurrency: 'EUR' },
}

const FAQS = [
  {
    q: 'Can I add chapters to an M4B that has none?',
    a: 'Yes. Drop the file, then use "Add chapter" to place markers at the times you want, each with its own title. It also works the other way — you can remove or re-time existing chapters.',
  },
  {
    q: 'Does editing re-encode the audio?',
    a: 'No. Only the chapter markers, tags, and cover change; the audio stream is copied through untouched. That means no quality loss and a near-instant save, even for a long book.',
  },
  {
    q: 'What can I edit?',
    a: 'Chapter titles and start times (add, remove, rename, re-time), the book title, author, narrator, year or full release date, genre, series, disc number and description, and the cover image (keep, replace, or remove). Tags the editor has no field for, such as a track number, comment or copyright, are kept as they are.',
  },
  {
    q: 'Can I paste a list of chapter names or times?',
    a: 'Yes. "Paste a chapter list" takes a start time and a title per line, like a chapters.txt or the chapters in a YouTube description, and makes those the chapters. A list of only titles, one per line, renames the chapters that are there, in order. "Copy the list" gives you the chapters as text in the same form.',
  },
  {
    q: 'Can I rename all chapters at once?',
    a: 'Yes. "Find & replace in titles" changes text in every title and shows how many it changes first. One click also removes track numbers, removes text every title shares (like the book\'s name in front of each), or names them Chapter 1, 2, 3. Every change can be undone.',
  },
  {
    q: 'How do I change the cover of an M4B?',
    a: 'Drop the M4B, then click "Replace image" under Cover (or "Add cover" if it has none) and pick a JPG, PNG or WebP. It\'s fitted to a square of up to 1200×1200 and embedded when you save. "Remove cover" takes it out.',
  },
  {
    q: 'Are my files uploaded anywhere?',
    a: 'No. Editing runs entirely inside your browser using a WebAssembly build of FFmpeg. Your audiobook never leaves your device. Open your browser\'s Network tab while saving to verify there are no uploads.',
  },
  {
    q: 'How do I enter chapter times?',
    a: 'As H:MM:SS measured from the start of the book (for example 1:23:45), or plain seconds. The first chapter must start at 0:00:00, and times must increase and stay within the book length. The list shows whole seconds, but a chapter whose time you leave alone keeps its exact start.',
  },
]

const faqLd = {
  '@context': 'https://schema.org',
  '@type': 'FAQPage',
  mainEntity: FAQS.map((item) => ({
    '@type': 'Question',
    name: item.q,
    acceptedAnswer: { '@type': 'Answer', text: item.a },
  })),
}

export default function EditM4bPage() {
  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(softwareApplicationLd) }} />
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(faqLd) }} />
      <div className="mx-auto max-w-5xl px-4 py-6">
        <section className="py-10 text-center sm:py-14">
          <h1 className="text-4xl font-bold tracking-tight text-zinc-900 dark:text-zinc-50 sm:text-5xl">
            M4B editor: chapters, tags &amp; cover
          </h1>
          <p className="mx-auto mt-4 max-w-2xl text-lg text-zinc-600 dark:text-zinc-400">
            Edit an M4B file right in your browser: rename, add, remove, or re-time chapters, fix the
            tags, and change the cover, without re-encoding the audio.{' '}
            <strong className="font-semibold text-zinc-800 dark:text-zinc-200">Your files never leave your device.</strong>
          </p>
        </section>

        <M4bEditor />

        <section aria-labelledby="how-heading" className="mt-16 border-t border-zinc-200 pt-10 dark:border-zinc-800">
          <h2 id="how-heading" className="text-2xl font-semibold text-zinc-900 dark:text-zinc-50">
            How M4B editing works
          </h2>
          <p className="mt-2 max-w-2xl text-sm text-zinc-600 dark:text-zinc-400">
            Drop a finished M4B and the tool reads its chapters, tags, and cover. Adjust anything —
            chapter titles and times, the book metadata, the cover — then save. Because only the
            markers and metadata change, the audio is copied rather than re-encoded, so there is no
            quality loss and the save is fast. Everything runs locally through a WebAssembly build of
            FFmpeg; nothing is uploaded.
          </p>
        </section>

        <section aria-labelledby="faq-heading" className="mt-16 border-t border-zinc-200 pt-10 dark:border-zinc-800">
          <h2 id="faq-heading" className="text-2xl font-semibold text-zinc-900 dark:text-zinc-50">
            Editing M4B: common questions
          </h2>
          <dl className="mt-6 space-y-5">
            {FAQS.map(({ q, a }) => (
              <div key={q} className="rounded-lg border border-zinc-200 bg-white p-5 dark:border-zinc-800 dark:bg-zinc-900">
                <dt className="text-base font-semibold text-zinc-900 dark:text-zinc-100">{q}</dt>
                <dd className="mt-2 text-sm leading-relaxed text-zinc-600 dark:text-zinc-400">{a}</dd>
              </div>
            ))}
          </dl>
        </section>

        <ToolLinks id="related-heading" heading="More M4B tools" exclude={['/edit-m4b-chapters']} />
      </div>
    </>
  )
}
