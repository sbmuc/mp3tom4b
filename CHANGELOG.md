# Changelog

> New entries go on top. Each entry should be user-facing language describing the change. Implementation details belong in commit messages, not here.

The format is based on [Keep a Changelog](https://keepachangelog.com/), and this project adheres to semantic-ish versioning.

---

## [1.28.3] — 2026-12-27

### Fixed
- **An MP3 without sound is pointed out when you add it.** An MP3 that ends right after its header, such as the empty last piece a splitter can leave, still says how long it should be. So the converter took it, and stopped on it at the very end, because the shortest files come last: with a big book that could be after 20 minutes of work. Now the file list marks such a file at once, and the rest converts when you remove it. Add chapters refuses it when you add it.
- **Cancel is a cancel.** If you opened another page during a conversion and came back, Cancel ended in "Conversion failed". And if you cancelled while the converter was still loading, or looking for pauses in a long file, the conversion went on out of sight, and the one you started next could fail because of it. Now a cancelled conversion stops at once and leaves the next one alone. The compressor and Add chapters had the same problem while loading, and there it's gone too.
- **Firefox says what's wrong with a changed file.** When a file was changed, moved or deleted after you added it, Firefox showed an error full of codes. Now every tool explains there, as in other browsers, what happened and what to do. The converter and Add chapters also notice a file that got shorter before they start.

---

## [1.28.2] — 2026-12-27

### Fixed
- **Add chapters no longer stops on some MP3s.** Since 1.28.1 it ended with "ffmpeg exited with code 1" when a chapter started right at the end of the file ("The End", in some lists), or when a chapter was a fraction of a second longer than 20, 40 or 60 minutes. "Split evenly" could run into the same error by making a last chapter of a few milliseconds. A mark at the very end could also stop the compressor ("FS error") and the merger, which said it had run out of memory. All of these work now.
- **A chapter starts with its first sound.** Add chapters and the compressor cut a long book at the chapter starts, to encode several parts at the same time. In an MP3 the first sound after such a cut was missing or distorted, for up to a tenth of a second. That is enough to lose the first letter when someone speaks right at the start. Each part now takes the bit of sound before it along, so nothing is lost at a cut.
- **What you download is what you made.** If you dropped a second book while a tool was still working on the first, you got the first book's audio under the second one's name. While a tool works, files can now not be added, removed or reordered. And when you corrected a title or a chapter during the work or after it, the finished file took the new name, but the correction wasn't in it. Now it keeps the name it was made with, and a note says how to get your changes in.
- **A part's heading no longer gets the rest of the book.** Some books have a heading that starts at the same moment as its first chapter. M4B to MP3 made an MP3 of that heading with everything after it in it; now the heading gets no MP3 of its own. The chapter editor can save such a book now, too.
- **The time left.** In Add chapters it was many times too high for FLAC files, and it jumped when a recording had to be mixed to mono a second time. In the converter it could be several times too high at the start of one long file.
- **Pasted lists.** Times with more than three decimals, as ffmpeg writes them, no longer leave digits in the title, and two chapters in the same second are both kept.
- **The Tools menu stays on the page** when the browser's text size is set to large.

---

## [1.28.1] — 2026-12-24

### Fixed
- **Chapters stay exactly where they are when you edit a book.** The chapter editor and Add chapters show start times in whole seconds, and saved them that way too: if you changed only a title, every chapter in the book moved back to the whole second before it, up to a second too early. Now a chapter keeps its exact start unless you type a new time. Times from a cue sheet and from a pasted chapter list stay exact as well, and "Copy the list" writes the fraction of a second along. A book with two chapters inside the same second can now be saved too; the editor used to refuse it.
- **The time left is right from the start.** When you compressed a 27-hour book, the page first said 2 minutes, and it took 10. The quick steps before the encoding were counted as if the rest would go as fast. The compressor, M4B to MP3, Add chapters and the merger now go by the encoding alone, and by how long each chapter is. In M4B to MP3 the bar also moves inside a chapter, instead of standing still until the next one.
- **The menu fits on small phones.** On screens up to 360 pixels wide the GitHub link stuck out on the right, and every page could be pushed sideways.

---

## [1.28.0] — 2026-12-22

### Added
- **The converter keeps the chapters inside your files.** A podcast episode with chapter marks, or a book saved as one MP3 or M4A, came out as a single chapter, without a word about the chapters that were lost. Now the chapters inside MP3, M4A, OGG, Opus and FLAC files go into the M4B, each where its audio is. The file list says how many a file has and opens to show and rename them, and the tools for the whole list (paste, copy, find & replace) work on them too. If you'd rather have one chapter per file, pick that above the list. You can still change your mind after converting: "Update M4B" does it without encoding again.

### Changed
- **The progress line counts files.** It says "Encoding files… (3 of 12 done)" instead of "Encoding chapters…", because a file can now hold more than one.

### Fixed
- **Podcasts with a picture for each chapter.** In an M4A like that, the player and Add chapters could read the pictures instead of the chapter titles.

---

## [1.27.0] — 2026-12-22

### Added
- **Tell Add chapters how many chapters there are.** If you know the number, fill it in next to "Detect from silence", and the chapters start at the longest pauses in the recording. In two narrated books of 21 and 29 hours, that put 33 of the 36 and 33 of the 37 chapter starts in the right place. The rest you can hear and correct in the list, as before.
- **Undo for "Detect from silence" and "Split evenly".** Both replace the whole list, titles you typed included. Undo next to the result brings the old list back.

### Changed
- **Detection finds more of the real chapter starts.** When pauses are close together, it now uses the longest instead of the first. In the two books above it used to miss 7 of the 36 and 15 of the 37 chapter starts, and now it finds them all.
- **Long files start with better settings.** For a file of an hour or more, detection starts with pauses of at least 3 seconds and chapters of at least 5 minutes. With the 1.5 seconds and 1 minute from before, one of the books came out with 276 chapters instead of 37; now it's 50. Shorter files start with the same settings as before.
- **One scan is enough.** Every try used to go through the whole file again. Now it's scanned once, and other settings apply at once.

### Fixed
- **A chapter starts inside the pause.** At a short pause, it could start up to a quarter of a second too early, in the last word of the chapter before.

---

## [1.26.0] — 2026-12-22

### Added
- **Mono, for books read by one voice.** The converter, the compressor and Add chapters have a new "Mono" option under the bitrate. It mixes left and right into one channel, so a low bitrate goes further: at 64 kbps a stereo M4B keeps high tones up to about 12 kHz and a mono one up to about 17 kHz, and at 48 kbps that's 8 against 16 kHz. The file stays about the same size, and encoding is faster. The option says what mono gains at the bitrate you picked. It's off until you tick it, because music and full-cast recordings use the difference between left and right, and it's only there for files that have two channels. A recording whose channels would cancel each other out, as one with a miswired right channel does, is noticed and mixed the right way, so it never comes out silent.

### Fixed
- **M4A files are read for what they really hold.** The header of an M4A says "stereo" for mono files too, and gives half the real sample rate for some HE-AAC files (a format for low bitrates). When the converter had to encode such a file, the M4B lost high tones for nothing. It now goes by the settings of the audio itself.

---

## [1.25.6] — 2026-12-20

### Fixed
- **MP3s without a length header get their real length.** An MP3 normally says in its first frame how long it is. When it doesn't, browsers estimate the length from the first few seconds, and for a variable-bitrate file that opens with silence that can be twice the real length or more. The file list then showed the wrong time, the bitrate advice took the file for 32 kbps and picked 32, and after converting the finished card said the healthy file might be damaged. Such files are now counted frame by frame when you add them, in the converter and in Add chapters, which takes about a second for a long book. A file that was really cut off still gets the warning.

---

## [1.25.5] — 2026-12-20

### Changed
- **The FAQ explains why a book with many silent pauses comes out below the bitrate you picked** (issue #32). Pauses of total digital silence, which many audiobooks have after noise removal, cost the encoder almost nothing. So such a book can come out 10 to 20% lower, for example 55 kbps when you picked 64, while the speech still gets the full bitrate.

---

## [1.25.4] — 2026-12-19

### Changed
- **The converter says when your files keep their own bitrate** (issue #32). Files that are AAC already (.m4a) at about the bitrate you picked or below are joined as they are, without re-encoding: much faster, with nothing lost. But the M4B then keeps their bitrate, so picking 64 kbps could give 69 or 55 without a word. A note under the bitrate now says so before you convert, the size estimate uses their bitrate, and the finished card says the files were joined without re-encoding and at about what bitrate. The FAQ explains the other reasons a bitrate differs a little from the one picked.
- **The online lookup says it doesn't fill in the narrator** (issue #33). iTunes and Open Library, the sources it asks, don't list narrators. A line under the results now says so, and the FAQ answer is clearer.

---

## [1.25.3] — 2026-12-18

### Fixed
- **Add chapters refuses a file it can't read as soon as you add it.** An empty or broken file, or one that isn't audio, was taken without a word, so you could set up all the chapters before "Create chaptered M4B" said it couldn't tell how long the file was. It now says at once that the file can't be read and may be incomplete (still downloading or copying?), damaged, or not an audio file. A file that was already there stays.
- **Adding the same file to Add chapters again keeps your chapters.** When a file was changed, moved or deleted after you added it, the advice was to add it again, but that started over and threw away the chapters you had set or pasted. Adding the same file again (same name and length) now replaces only the file: the chapters, title, author, cover and bitrate stay, and a line says so. The message after such a failure now says exactly that, instead of telling you to remove the file first.
- **Add chapters checks the file before it starts,** as the converter does since 1.25.2: one that can't be read any more is reported when you click Create, before anything runs. A quick double click no longer starts two runs.
- **The merger warns before making a book that's too big for the browser.** Above about 2 GB (the size of the files when they're joined without re-encoding), a note before the merge says it may fail at the end, and what to do instead: merge fewer books into one, or make the books smaller first with the compressor (at 48 kbps, 72 hours come to about 1.4 GB). When such a merge does fail at the end, the message now says the book is too big for your browser to hold, instead of showing the browser's own error text.

---

## [1.25.2] — 2026-12-15

### Fixed
- **The editor and M4B to MP3 refuse a file they can't read as soon as you add it.** An empty or broken M4B showed as a book with one chapter, so you could spend a long time on the chapters before saving failed with "ffmpeg couldn't read the input". They now say at once that the file can't be read and may be incomplete (still downloading or copying?), damaged, or not an M4B, as the compressor and the merger already did.
- **The converter checks your files before it starts.** A file that was changed, moved or deleted after you added it can't be read any more, and the conversion used to fail on it partway, after minutes of encoding. When you click Convert, each file is checked first. Such a file is marked in the list ("Changed, moved or deleted since you added it — remove it and add it again"), and nothing starts until it's removed. When a conversion does fail on such a file, it's marked the same way, so you see which one it was.

---

## [1.25.1] — 2026-12-10

### Changed
- **A clearer message when an audio file changes on disk during a run.** The browser only keeps a reference to each file you add, and stops reading it once the file is changed, moved or deleted, even if it's only saved again or still downloading, syncing or being copied (Safari is stricter here than Chrome). The message used to ask whether the file was moved, renamed or deleted. It now names these causes and says what to do: remove the file, add it again, and leave the files alone until the run is done. Adding it again without removing it first didn't help, because the converter and the merger skip a file that's already in the list.

---

## [1.25.0] — 2026-12-08

### Added
- **Support and privacy pages for the coming iPhone and iPad app**, at /app/support and /app/privacy. They aren't linked from the site or shown in search results until the app is in the App Store.

---

## [1.24.2] — 2026-12-07

### Fixed
- **A cover changed on disk after you added it no longer breaks the conversion.** The browser read a dropped or picked cover from the disk again only at the end of the conversion. If the image had been replaced, moved or even just saved again in the meantime, the run failed after the whole encode with "The source image could not be decoded." Every tool now keeps its own copy of the cover from the moment you add it.
- **A cover that can't be used is found before encoding, with a clear message.** The converter now prepares the cover first, so a problem stops the run at once instead of after the encode, and the message says the cover couldn't be used and that the audio files are fine.

### Changed
- When the converter can't be downloaded, the failure counts now say how: no answer, an error from the server, a download that broke off, or no memory for it. Nothing about the files; the privacy policy already covers "the kind of error".

---

## [1.24.1] — 2026-12-05

### Changed
- **The FAQ says how long an audiobook can be.** A new answer explains the limit of about 90 hours, and that from about 25 hours a book can take a few gigabytes of memory. The answer about running out of memory now also covers compressing, merging, editing and adding chapters, where a lower bitrate hardly helps.

---

## [1.24.0] — 2026-12-05

### Added
- **A warning before a book that is too long for the browser.** Above about 90 hours, the converter, compressor, merger and Add chapters say before you start that the book is longer than a browser can put together, at any bitrate. You no longer find out from a failed run. In tests a 91-hour book still compressed, and a 104-hour book could not be done.

### Fixed
- **The compressor and Add chapters keep showing progress to the end.** During the last step ("Finalizing audiobook…"), which takes minutes on a long book, the progress bar disappeared. The screen could also lock, closing the tab gave no warning, and the start button worked again. All tools now share one rule for when they are busy.
- **Long books need less memory.** The compressor, Add chapters and the merger now let go of the pieces they no longer need before joining them, the most memory-hungry moment of a run. A laptop ran out of memory at that join while compressing a 26-hour book. In tests that book now peaks at about 3.5 GB for the whole browser instead of 4.2 GB, and the join is no longer the peak.
- **Running out of memory gives advice that helps.** The compressor, Add chapters, merger and editor no longer suggest a lower bitrate: for a whole book the memory needed depends on its length, and a lower bitrate hardly changes it. A 26-hour book failed at 48 and again at 32 kbps. They now suggest closing other tabs and programs or restarting the browser. The converter keeps its advice, since there the bitrate does matter.

---

## [1.23.2] — 2026-11-27

### Fixed
- **A merge or compression too big for the browser says so in every case.** Since 1.21.1 the merger and compressor say a book is too big for the browser when it can't hold the parts while putting them together. When the engine reported that as plain text rather than as an error, they still asked whether the file had been moved. They now give the right message either way.

### Changed
- Failure counts from the editor now carry the step it stopped at (cover, reading, copying or reading the result) and the size, length and number of chapters of the book, as the merger's and compressor's already do, so a failed save can be traced. The converter's "Update M4B" uses the same save, so its failures carry the step too. Never a file or chapter name; the privacy policy already lists these figures.
- The step a tool stopped at is now also counted when the engine reports the error as plain text, which it does for most errors inside the engine. Until now those failures came without a step.

---

## [1.23.1] — 2026-11-24

### Fixed
- **Add chapters keeps an M4B's other tags.** Redoing the chapters of an M4B dropped the tags the form has no field for, such as a track number, comment or copyright, as the editor did until 1.23.0. They're now kept. An MP3's own tags still stay behind, since a CD set's track number doesn't describe the book.
- **Find & replace says when a title would be left empty.** Removing the whole of a title keeps the title as it is, but the button said "No title has this". It now says "That would leave the title empty", and the examples say how many titles stay as they are.
- **The chapter list tools take the focus when opened**, so the keyboard goes straight on to the list box or the Find field instead of through the other buttons first.
- Add chapters' error heading now reads "Adding chapters failed.", like the other tools'.

---

## [1.23.0] — 2026-11-24

### Added
- **A full release date.** The year field in every tool now also takes a date, like 2024-04-03 (or a month, 2024-04), and reads one back from a file. A year alone works as before. Asked for in [issue #21](https://github.com/sbmuc/mp3tom4b/issues/21).
- **Disc number.** The converter, the editor, the merger and Add chapters have a disc number field next to the series ("2", or "1/2" for the first of two parts), shown by Mp3tag as Discnumber. Asked for in the same issue.

### Fixed
- **The editor keeps the tags it has no field for.** Saving a book in the editor wrote only the tags it shows, so a track number, comment, copyright and other tags set in Mp3tag or elsewhere were lost, a disc number too, and a release date became just the year. Those tags now stay as they were; only the fields in the editor are changed.

---

## [1.22.0] — 2026-11-24

### Added
- **Paste a chapter list.** In the editor and in Add chapters, "Paste a chapter list" takes a start time and a title per line (a chapters.txt, the chapters from a YouTube description, a Nero/OGM chapter file, times in front of or after the titles, with or without hours or milliseconds) and makes those the chapters. A list of only titles, one per line, goes onto the chapters already there, in order, and says what happens when the counts differ. On the homepage, pasted titles go onto the files.
- **Copy the chapter list** as text, with each chapter's start time, to keep, to share, or to paste into another book.
- **Find & replace in chapter titles** on the homepage, in the editor and in Add chapters, with a count and examples before anything changes. One click removes the track numbers, or the text every title starts or ends with ("Book Title - ", " (Unabridged)"), or names the chapters Chapter 1, 2, 3… Every change can be undone.
- **Series and description.** The converter, the editor, the merger and Add chapters have fields for the series, the book's number in it, and a description, folded away until you need them. They're saved where Audiobookshelf reads them; the tools read them back from a file, and the compressor keeps them. Looking a book up on iTunes now fills in its description too.

### Fixed
- **Saving in the editor no longer drops a book's description.** The editor saved only the tags it showed, so a description an M4B came with was lost; it is now shown and kept.

### Changed
- The anonymous usage counts now also say whether a series or description was filled in (yes or no, never the text), and count the chapter list tools by which one was used and on how many chapters. The privacy policy says so.

---

## [1.21.3] — 2026-11-24

### Fixed
- **A failure no longer leaves the progress bar stuck.** When one chapter failed while others were still being encoded, the converter, compressor and Add chapters put the progress bar back over the error message, and the page sat on "Encoding…" for good. The error now stays, and the button works again.
- **Add chapters takes a file whose name says the wrong format.** An AAC, FLAC or WAV file named .mp3 (as some downloads come) failed at once with "ffmpeg exited with code 1", every time. It now gets its chapters like any other file.
- **A cover in the audio file that can't be read is left out instead of failing the conversion at the very end.** The converter and Add chapters now check it when the file is dropped, as they already did for a picked cover, and say so.
- **The compressor says at once when it can't read a file**, for example one that hasn't finished downloading, instead of showing it as a book without chapters and failing when you press Compress.
- Add chapters no longer says "out of memory" for a file whose length the page couldn't read; it reads the length itself. A chapter past the real end of a file that's shorter than its tags said is left out, instead of failing with "FS error".

### Changed
- Failure counts from Add chapters now carry the step it stopped at, the file's type (such as MP3, from a fixed list), its size and length, the number of chapters and the bitrate, as the other tools do. Never a file or chapter name.

---

## [1.21.2] — 2026-11-21

### Fixed
- **A failed "Update M4B" no longer keeps failing.** When putting new titles, tags or a cover on a finished M4B failed, the button stayed "Update M4B", and trying again failed the same way (seen twice in a row in Safari). It now goes back to "Convert to M4B", so the next try makes the M4B from scratch.
- A file that disappeared while a tool was reading it (moved, renamed or deleted, or on a drive that was disconnected) now gets the message asking whether it was moved, instead of a technical error.

---

## [1.21.1] — 2026-11-20

### Fixed
- **Merging or compressing a book too big for the browser says so.** When the browser could no longer hold the encoded parts while putting the book together, the merger and compressor asked whether the file had been moved. They now say the book is too big for the browser and what to do, as the converter does.

### Changed
- Failure counts from the merger and compressor now carry the step they stopped at and the size and length of the book, as the converter's already did, so long merges and compressions that fail can be traced. Never a file or chapter name; the privacy policy already lists these figures.

---

## [1.21.0] — 2026-11-15

### Added
- **Listen where a chapter starts before the M4B is made.** In Add chapters, every chapter in the list has a play button that plays your file from two seconds before that chapter, so you hear whether a chapter found in the silences starts at a real break or in the middle of a sentence, and can fix the time or detect again with another pause length. Each chapter's length is shown next to it too. Asked for in [issue #17](https://github.com/sbmuc/mp3tom4b/issues/17).

### Fixed
- Add chapters now cuts a long title or author in the download's name at about 80 characters, as the other tools do since 1.20.1.

---

## [1.20.2] — 2026-11-14

### Changed
- **Tidier links to the other pages.** The list at the bottom of every page mixed formats and tools in one ragged block, its rows nearly touching. Formats are now one row of equal buttons, and the tools are cards that say in a line what each one does.

---

## [1.20.1] — 2026-11-12

### Fixed
- **The compressor takes an M4B with MP3 audio inside.** Some tools make those; compressing one stopped at once with "ffmpeg exited with code 1". It now becomes an AAC M4B like any other, with its chapters, tags and cover. Add chapters had the same problem with such files, and with .weba files.
- **Add chapters keeps an M4B's chapters.** An M4B that already has chapters now opens with them in the list, titles included, so adding or moving one doesn't mean typing all the others again. A cue sheet dropped with it still wins.
- **Any year is accepted.** The converter showed an error for a year before 1900 (LibriVox classics often carry the year the book came out) but wrote it into the M4B anyway. Every tool now takes any four-digit year, and the converter waits for a year that isn't one to be fixed, as the other tools did. The field's example no longer looks like a filled-in value.
- **Long chapter titles no longer break the ZIP of MP3s.** A title of 250 characters gave a file name too long to unzip. Names are now cut at about 80 characters, at a word; the full title stays in the MP3's tags. The same goes for every download's name.
- **Room for chapter titles on a phone.** The converter's file list showed about ten characters of a title at phone width; the length now sits under the title, and the title gets twice the room.
- The player's message for an audio format the browser can't play (mostly ALAC, Apple's lossless format) sent you to the converter, which doesn't take M4B files. It now points to Safari or the compressor, which turns it into AAC and keeps chapters, tags and cover.
- The homepage says under the drop zone and in the footer that your files never leave your browser, and the footer has a contact address.

---

## [1.20.0] — 2026-11-10

### Added
- **More audio formats.** Besides MP3, M4A, WAV, FLAC, OGG and Opus, the converter and Add chapters now take AAC, AIFF, WMA, WebM, MKA and MP2 files, and the sound of an MP4 video such as a recorded lecture. They were turned away as "not audio" although the converter could read them all.
- **32 and 48 kbps.** A book that is already 32 kbps (many older rips are) now gets 32 kbps by default, with a note saying why. At 64 it came out twice its size and sounded no better. The compressor offers 32 and 48 kbps too, so a 64 kbps book can still be made smaller.
- **Damaged files are pointed out.** When part of a file can't be read, the chapter comes out shorter than the file: a 30-second file became a 15-second chapter without a word. The result now names such chapters, with how long they are and should be, so you can check them in the preview.

### Fixed
- **No more endless "Downloading converter… 2%".** When the converter itself couldn't be downloaded (offline, or blocked by an ad blocker or a network filter), every tool sat still, or said your file was damaged. They now say the download failed and what to check, and trying again works.
- **Changing a title, a tag or the cover after converting no longer means converting again.** The change is put on the finished M4B in a moment ("Update M4B"), without encoding the audio again. Sorting the list after converting now also clears the old download, which used to stay up as if it were current.
- **One long file converts about twice as fast.** A book that is one long file used one processor core while the others sat idle. It is now cut into pieces that are encoded side by side (an hour of speech: 64 s before, 31 s now), and the cuts are placed in the pauses, so no join can be heard. The longest files also start first, so a long file at the end of a book no longer keeps the others waiting.
- **Sharper covers.** Covers were re-compressed twice, the second time at a low quality, and small covers were enlarged to 1200×1200, which made the file bigger without adding detail. A cover is now saved once at high quality, at its own size up to 1200×1200. The cover zone also takes WebP, GIF and BMP images, which it used to ignore without a message. iPhone HEIC photos get a message explaining that only Safari can open them.
- **Copy-protected books are named as such.** Audible (.aa, .aax) and iTunes Store (.m4p) files now get a message that they are DRM-protected, instead of "not audio". An M4B dropped on the converter links to the M4B tools.
- **Screen readers name the chapter you move.** Reordering by keyboard used to announce internal ids ("Draggable item 9f9c… was dropped over droppable area 1b7d…"); it now says the chapter's title and its new position.
- The converter's first download is about 10 MB, not 31 MB as the label said (it is compressed on the way).
- A chapter title left blank is written as "Chapter N", as in the editor.
- In Safari, closing a preview while it was still loading (for example by sorting the list after converting) logged an error; the player now lets go of the file first.

---

## [1.19.2] — 2026-11-09

### Fixed
- **Out-of-memory failures in Safari and Firefox are recognised.** Each browser words them differently ("Out of bounds memory access" in Safari, "index out of bounds" in Firefox); they showed a technical message instead of the advice to close other tabs or pick a lower bitrate. They now get the advice, like Chrome.
- **A damaged or DRM-protected file says so.** When most of a file can't be decoded (seen with an M4B after 17 minutes), the message now says it may be damaged or protected with DRM, like books bought from Audible, which no converter can open.
- The site has a favicon.ico for browsers and services that look for one.

### Changed
- Failure counts also carry the browser's name for the error (such as "RangeError"), from a fixed list, so the remaining unexplained failures can be told apart. The privacy policy says so.

---

## [1.19.1] — 2026-11-06

### Security
- **The browser now enforces the privacy promise.** A Content Security Policy only lets the site's pages connect to the site itself and, for the optional metadata lookup, to iTunes and Open Library; any other connection is blocked by the browser. The privacy policy and the FAQ say so.
- The anonymous-usage script (Umami) is now a reviewed copy on this site instead of being fetched live from Umami, so it can only change through a reviewed update. (Umami's own copy changed on 5 November.)
- Standard security headers: no MIME sniffing, a stricter referrer policy, unused browser features (camera, microphone, location, payment, USB) switched off, and the site can't be framed by other sites.

---

## [1.19.0] — 2026-11-06

### Added
- **A note when a higher bitrate won't help.** Converting 64 kbps MP3s at 256 kbps makes the M4B bigger, not better; the bitrate picker now says so and offers the setting that keeps everything ("Use 64 kbps"). It also explains when the sample rate is the limit: on 22 kHz audio the encoder tops out at about 110 kbps, whatever you pick.

- **A warning before a book that is likely too big for the browser.** Above about 2 GB the M4B may not come together: a 3.8 GB book failed after an hour of encoding. The bitrate picker now warns before you start, with the size at 64 kbps.

### Fixed
- **The size estimate matches what you get.** It assumed the chosen bitrate, but on 22 kHz audio 256 kbps comes out at about 110 kbps, so a book estimated at 5.3 GB came out at 1.9 GB. The estimate now uses what the encoder really reaches.
- **A clear message when a book is too big after all.** Instead of a technical "NotReadableError" when joining the chapters, it says the book is too big for the browser and what to do. A source file moved or deleted mid-conversion is reported as such too.
- **A closer time estimate when files differ.** A file being encoded is now projected at its own pace: 22 kHz mono chapters took twice as long per minute of audio as a 44.1 kHz file, which made the estimate about half an hour too high on a mixed set.

---

## [1.18.2] — 2026-11-05

### Fixed
- **A steadier "time remaining".** With chapters of very different lengths, say short chapters and one file of 11 hours, the estimate could jump from 11 minutes to an hour and back. Progress now counts each file by its length, and the estimate plans the remaining files over the parallel encoders, so it sees a long last file coming. It also counts down smoothly instead of standing still and jumping.
- **More out-of-memory failures are recognised.** ffmpeg words some of them differently ("Error allocating…"); they now get the advice to close other tabs or pick a lower bitrate too.

---

## [1.18.1] — 2026-11-04

### Fixed
- **Trying again after a failure now works in the same tab.** When a conversion failed, for example because the browser ran out of memory, a second attempt could fail straight away until the page was reloaded. Every tool now starts the next attempt fresh.
- **Running out of memory is recognised as such.** Some memory failures showed a cryptic message instead of the advice to close other tabs or pick a lower bitrate; they now get that advice. A damaged input file is reported as one too.
- **M4B to MP3 uses far less memory on long books.** The MP3s go into the ZIP as they are made, instead of all of them being held in memory and then copied once more into the ZIP.

### Changed
- Failure counts now also carry the encoder's error code and the step that failed (never a file or chapter name), so problems can be found and fixed. The privacy policy says so.

---

## [1.18.0] — 2026-11-03

### Added
- **The M4B player picks up where you left off.** Open the same file again and it continues where you stopped, with a button to start from the beginning instead. Your place is kept only in your browser on this device, under a scrambled code rather than the file name, and is forgotten when you finish the book. The privacy policy says so.
- **Edit chapters & tags, straight from the result.** Every tool that makes an M4B now has a button that opens the finished file in the editor, so fixing a chapter title, a tag or the cover takes seconds, without downloading and dropping it again.

### Changed
- **Chapter titles without track numbers.** When every file's title starts with its number, like LibriVox's "01 - The Happy Prince", the number is left out: "The Happy Prince". Titles where only some start with a number, like "1984", are kept as they are, and so are numbers that are all that tells the chapters apart ("01 Book Title", "1 of 3").

---

## [1.17.0] — 2026-11-03

### Added
- **Guides.** Three new pages, linked from every page's footer: *M4B on iPhone* (Apple Books from a Mac or a Windows PC, or BookPlayer without a computer), *M4B on Android* (getting the file over, and Voice or another audiobook app), and *LibriVox to M4B* (the converter, with how to turn a LibriVox ZIP and its cover into one M4B). "Where to listen" and the FAQ link to them.

### Fixed
- After dropping a ZIP with a cover next to it, the notice no longer says the cover came from the ZIP.

---

## [1.16.0] — 2026-11-03

### Added
- **Where to listen.** Every new audiobook (from the converter, the merger and Add chapters) now comes with a short guide to getting it into Apple Books on a Mac, onto an iPhone, iPad or Android phone, into Audiobookshelf, or into the site's own M4B player. The FAQ answers the same question.
- When a tool fails, the error now says where to report it if it keeps happening: a GitHub issue or an email.

### Changed
- Clicking Convert while a file can't be read now takes you to that file and its remove button, instead of to the top of the page.
- On phones and tablets the drop zones say "Tap to choose …" instead of "Drop …, or click to browse".
- The example values in the book details ("e.g. The Hobbit") no longer look like filled-in fields.

---

## [1.15.0] — 2026-11-03

### Added
- **Cue sheets give exact chapters.** Drop one long audio file together with its .cue file (the cue sheet rippers like EAC, foobar2000 and XLD write) and every track becomes a chapter, with its exact time and title, instead of guessing from silences. On the homepage the note says how many chapters the cue sheet has and opens Add chapters with them filled in; on Add chapters you can drop the audio and the .cue together. The cue sheet's title and performer fill the book's title and author when the file has no tags. Cue sheets in older encodings and inside ZIPs work too; cue sheets that span several files (one per CD) aren't supported yet and are reported instead of being silently skipped.

---

## [1.14.0] — 2026-11-02

### Added
- **One long file? The converter now points you to chapters.** The converter makes one chapter per file, so a single long MP3 came out as one chapter (GitHub issue #1). When you drop one file of 15 minutes or more, a note offers "Add chapters to this file": it opens Add chapters with that file, the details you filled in, and the cover you dropped, so you can put chapters at the pauses or every few minutes without dropping anything again.
- The homepage's first-visit note and the FAQ say how to get chapters into one long file.

---

## [1.13.0] — 2026-11-01

### Changed
- Runs on Next.js 16 and React 19. Next.js 14 no longer gets security fixes; with this update the site's dependencies have no known vulnerabilities. Nothing changes in how the tools work.

---

## [1.12.2] — 2026-11-01

### Changed
- **Anonymous counts of finished and failed conversions.** Besides page views, the site now counts per tool whether a conversion finished or failed, with figures like the number of files, the bitrate, the book's length and, for a failure, the kind of error (for example "out of memory"). This uses Umami, which sets no cookies; it never receives your audio, file names, metadata, or covers, and browsers that send Do Not Track aren't counted. The privacy policy explains it.

---

## [1.12.1] — 2026-11-01

### Fixed
- Every page now shows its own link and the mp3tom4b image when shared on social media or in a chat. The tool and format pages had no image, and the About, FAQ, and Privacy pages pointed to the homepage.
- Screen readers announce what each file picker is for, and grey text and buttons in light mode have enough contrast to read. The "m4b" in the logo is a shade darker in light mode for the same reason.
- The homepage's main heading now says what the site does ("Convert MP3 to M4B audiobooks without uploading a single byte") instead of just the name; it looks the same.
- Updated the audio tag reader to a version that fixes a hang on deliberately malformed files.

---

## [1.12.0] — 2026-11-01

### Added
- **A Tools menu in the header.** Every page now links to all seven tools (convert, compress, edit, merge, M4B to MP3, add chapters, player), each with a one-line description. Before, the header only linked to the compressor.
- **"Add chapters" says what silence detection found.** After a scan, a line explains how many pauses it found and how many chapters it made, or why it made none. A new "Shortest chapter" setting (1 minute by default) controls how close together chapters may be. A scan that finds nothing no longer clears the chapters you already had.

### Fixed
- **A cover dropped together with the audio is kept.** If the MP3s carried their own cover art, it replaced the image you dropped alongside them, and dropping the image again said "Cover already set". Your dropped image now wins over art embedded in the audio; only a cover you picked in the Cover image section takes priority over a drop.
- **The site works in in-app browsers.** Opening mp3tom4b from the Reddit, Instagram, or Facebook app could show "Your browser is missing the APIs we need", because the site still required a browser feature it no longer uses. The warning now only appears when a browser really can't run the converter.

---

## [1.11.1] — 2026-10-27

### Fixed
- **Cover art no longer breaks a conversion.** The FFmpeg engine's JPEG encoder has a bug that real covers can trigger while being embedded. With such a cover the converter stopped with "Your browser ran out of memory", even for a 20-second file. The compressor, merger, "Add chapters", and the chapter editor (when it replaced a cover) stopped the same way or never finished; compressing a 9½-hour audiobook with its cover hung at "Finalizing". Covers are now embedded with standard JPEG tables, which don't have the bug. They look the same and come out about the same size.

### Changed
- The M4B player page now says up front that it plays M4B files on Windows, Mac, and phones, and explains how to skip between chapters.
- The chapter editor page is now titled "M4B Editor" and explains how to change an audiobook's cover.
- The compressor page explains step by step how to compress an audiobook. It no longer says the size depends on mono or stereo, or that the compressor makes mono files: only bitrate and length decide the size, and the compressor keeps the channels as they are.

---

## [1.11.0] — 2026-10-26

### Added
- **Drop a ZIP.** The converter and the merge tool take ZIP files as you downloaded them, from Google Drive, Dropbox, LibriVox or elsewhere. The audio inside is unpacked in your browser, in folder and name order, and a cover image in the ZIP becomes the cover. Several ZIPs can be dropped at once, so a book that Google Drive split across downloads comes together again. A 1 GB ZIP unpacks in about ten seconds, without being loaded into memory.

### Changed
- Dropping an M4B on the converter now says it's already an audiobook and points to the M4B tools, instead of calling it "not audio".

---

## [1.10.5] — 2026-10-26

### Fixed
- **The M4B tools need much less memory too.** The compressor, chapter editor, merger, M4B-to-MP3 splitter, and "Add chapters" loaded the whole audiobook into memory before starting, and some kept extra copies along the way. They now read your files from disk as they're needed and hand finished pieces to the browser straight away. With a 233 MB audiobook, the file data held at once roughly halves: editing 466 → 233 MB, compressing 485 → 252 MB, merging two copies 939 → 473 MB, and splitting into MP3s 248 → 16 MB. Speed is unchanged.
- Dropping a large M4B into a tool no longer loads the whole file just to read its chapters and length, so its details show up sooner.

---

## [1.10.4] — 2026-10-26

### Fixed
- **Merging M4B files dropped in together keeps each file's own chapters.** When several files were dropped at once, they were read at the same moment and could pick up each other's details: every part could show the last file's chapter titles, chapter count, or length, so the merged book got the wrong chapter names and, with parts of different lengths, chapters in the wrong place. Files are now read one after another.

---

## [1.10.3] — 2026-10-26

### Fixed
- **No more "Ran out of memory" after many steps.** The FFmpeg engine didn't fully clean up after each step it ran, and after about 65 MP3 encodes it crashed, even with hardly any memory in use. Splitting a book with more than about 60 chapters into MP3s failed this way every time, and converting several books in a row, or a book made of hundreds of files, could fail too. The engine now cleans up after every step; a 120-chapter book splits fine.
- **Long audiobooks need much less memory to convert.** The converter used to load every source file into memory and keep every finished chapter, the whole audiobook, and two extra copies of it there at once, so long books (and especially one long MP3) could end in "Ran out of memory". Source files are now read from your disk as they're needed, finished chapters are handed to the browser straight away, and the audiobook is copied out once. Converting a 10-hour book now keeps about half as much in memory while it's joined, and a single long file no longer has to fit in memory before converting starts.
- The out-of-memory message now says what helps: close other tabs, pick a lower bitrate, or convert a shorter audiobook. How many files you drop in makes no difference.
- A conversion that fails while joining no longer leaves its half-written audiobook in memory.

### Changed
- The FAQ explains what the memory needed depends on (the length of the finished book and the bitrate) and what to do if a conversion runs out of memory.

---

## [1.10.2] — 2026-10-13

### Changed
- The homepage's title in search results is shorter, so "Free, No Upload" is no longer cut off. It now reads "Convert MP3 to M4B Audiobook Online — Free, No Upload".
- The sitemap now gives each page the date its content last changed, instead of stamping every page with the date of the latest deploy.
- The search-result descriptions of the tool and format pages are shorter (under 160 characters), so search engines show them in full instead of cutting them off.

---

## [1.10.1] — 2026-10-12

### Fixed
- **"Look up online" finds the book when the author is written another way.** Searching "Harry Potter and the Half-Blood Prince" by "Joanne K. Rowling" listed only biographies of her, because iTunes knows her as "J.K. Rowling", and the search stopped there. Authors and narrators are now searched by surname, a search that finds only other books makes way for the next one, and the likeliest book comes first, ahead of summaries and study guides of it.
- Author and Narrator are swapped back whenever the book found names the narrator field's person as its author, however the name is spelled, not only after a narrator search.

---

## [1.10.0] — 2026-10-09

### Added
- **Preview before you download.** Every tool that makes an M4B (the converter, compressor, chapter editor, merger, and "Add chapters") now has a preview under the download button. Play the result right in the page, see its chapter list, and jump between chapters to check they start where they should, before the file goes to your phone.
- **M4B player** at `/m4b-player`: drop an M4B, M4A, or MP3 and play it in the browser with its cover, chapter list, chapter skipping, 15 s back / 30 s forward, and 0.75×–2× speed. Media keys and the phone lock screen control it too. The file plays from your device; nothing is uploaded or stored.

### Changed
- Every page's list of M4B tools now links to the player.

---

## [1.9.3] — 2026-09-26

### Fixed
- **Compressing an M4B and adding chapters to one long file now keep every chapter marker on its audio.** Both tools re-encode the book in pieces, and each piece comes out a few hundredths of a second longer. The markers used to stay at their old times, so they slipped further ahead of the audio with every chapter — roughly a second every 50 chapters — and skipping to a late chapter landed in the end of the one before.
- The progress label no longer says "Downloading converter (one-time, ~31 MB)…" on every visit; once the converter has loaded in your browser, later visits just say "Loading converter…".

### Changed
- Every format page (FLAC, WAV, M4A, OGG, Opus to M4B) now links to all the M4B tools, and the compressor page lists them under their own heading.

---

## [1.9.2] — 2026-09-22

### Fixed
- **Files with different audio settings now join cleanly.** A chapter recorded at another sample rate (say one 48 kHz file among 44.1 kHz MP3s) used to play slightly low and slow, and a mono file among stereo ones could make Apple's player stop reading the audiobook partway. Every chapter is now encoded to one common format first.
- **Chapter markers land where each chapter actually starts.** They used to slip a little further ahead of the audio with every chapter — roughly a second every 30 chapters — so skipping to a late chapter in a long book landed in the end of the previous one.
- M4A files are only copied without re-encoding when they already match each other and the bitrate you picked. Otherwise they're re-encoded, so the result has the bitrate you chose and the size estimate holds (previously a set of 256 kbps M4As stayed at 256 kbps whatever you selected).
- A backslash in the book title, author, or narrator (e.g. "AC\DC") is no longer dropped.

---

## [1.9.1] — 2026-09-07

### Added
- **Estimated time remaining** in every tool (compress, split, edit, merge, add chapters), not just the main converter — so you can tell whether a long job is worth waiting for.
- The one-time engine download is now stated plainly: the first run shows "Downloading converter (one-time, ~31 MB)…" instead of an unexplained pause, and just "Loading converter…" once it's cached.

### Fixed
- Chapter titles taken from filenames are no longer forced into English Title Case, which mangled Dutch and German names ("van der Meer"), deliberate capitals, and apostrophes, and left a triple space where a " - " separator was removed.
- "Split evenly" in the chapter tool no longer produces duplicate times on a short file (which its own validation then rejected); it caps the split at what fits and says so.
- Files that aren't audio are no longer discarded silently — they're listed by name, including when a drop contains nothing else (which previously did nothing at all). Rejected audio files are named too.
- A file that can't be read is now caught when you add it: the row is flagged and converting is blocked until you remove it, instead of failing part-way through. Files whose tags lack a duration now show one anyway.
- Invalid chapter rows are marked in place, with the reason on the row, instead of only a message next to the Save button.
- The download card no longer vanishes without explanation when you change a setting after converting — it now says why and prompts you to convert again.
- The cover preview is letterboxed on white in dark mode too, matching how the cover is actually embedded.
- Drag, reset, and remove buttons are now full-size touch targets.

---

## [1.9.0] — 2026-09-06

### Added
- **Add chapters to a single file** — a new tool at `/add-chapters-to-mp3` that turns one long audio file (MP3, M4A, M4B, WAV, FLAC, OGG, or Opus) into a properly chaptered M4B. Set the chapter marks three ways: split evenly into N chapters (or one every N minutes), auto-detect chapters from the silent pauses in the recording, or type the times by hand — then edit any of them. Metadata and cover (keep the file's own, upload a new one, or remove it) are set like the other tools.
- This fills the gap where one big MP3 could only become a single-chapter audiobook. The audio stays one continuous file; only chapter markers are added.
- The homepage and the other M4B tool pages link to it, and it's in the sitemap.

### Fixed
- Long books no longer run out of memory while converting: the file is split into chapter-sized pieces, re-encoded in parallel, then joined — the same bounded-memory approach the compressor uses — instead of re-encoding the whole file in one pass.

---

## [1.8.0] — 2026-09-06

### Added
- **Merge multiple M4Bs** — a new tool at `/merge-m4b` that combines several M4B/M4A files into one audiobook, ideal for multi-part books. Each file's chapters are shifted onto a single continuous timeline (or you can collapse each file to one chapter). Drag the files into the order you want; they're joined top-to-bottom.
- Smart joining: when the files share the same audio settings they're **stream-copied** together — no re-encode, no quality loss, and near-instant. When they differ, they're re-encoded to a common format so they play back seamlessly, with a clear notice and a bitrate choice.
- Set the combined book's title, author, narrator, year, and genre (prefilled from the first file), and **choose which file's cover to use** — or upload a new one, or remove it.
- The download is named `{Author} - {Title} (merged).m4b` so it won't overwrite the source files, and adding the same file twice is skipped with a notice.
- The homepage and the other M4B tool pages now link to the merge tool, and it's in the sitemap.

---

## [1.7.0] — 2026-09-06

### Added
- **Edit M4B chapters & metadata** — a new tool at `/edit-m4b-chapters` for fixing up an existing audiobook. Drop a finished `.m4b` and you can rename, add, remove, or re-time its chapters, correct the title/author/narrator/year/genre tags, and keep, replace, or remove the cover image. The chapter list re-orders itself by time as you edit, and the first chapter is pinned to the start of the book.
- Because only the markers, tags, and cover change, the audio stream is copied through untouched — no re-encode, no quality loss, and a near-instant save even for a long book. It also works on a chapterless file: add markers from scratch.
- The homepage, the compress page, and the M4B-to-MP3 page now link to the editor, and it's in the sitemap.

---

## [1.6.0] — 2026-09-06

### Changed
- Compressing an M4B is now much faster for chaptered audiobooks: the file is split at its chapter boundaries and the chapters are re-encoded **in parallel** across multiple workers, instead of one serial pass (roughly 2–3× quicker). Chapters, cover art, and metadata are preserved; files without chapters still use the original single-pass path.

### Added
- The compressor and the M4B-to-MP3 splitter now keep your screen awake while they run, so a long job isn't paused by the display going to sleep — matching what the converter already did. (Active while the tab stays in the foreground.)

---

## [1.5.0] — 2026-09-02

### Added
- **M4B to MP3 (split)** — a new tool at `/m4b-to-mp3` that splits an existing M4B audiobook into per-chapter MP3 files (bundled as a ZIP), or into a single MP3 when the file has no chapters. Each MP3 is named and numbered by chapter and tagged with the chapter title, track number, and the book's title and author. Everything runs in your browser; nothing is uploaded.
- Choice of MP3 bitrate (64 / 96 / 128 kbps) with an estimated total size and a chapter-list preview.
- The homepage and the compress page now link to the M4B-to-MP3 tool, and it's in the sitemap.

---

## [1.4.3] — 2026-09-02

### Added
- A favicon / browser-tab icon.
- The FFmpeg engine now starts downloading as soon as you add your first file, so it's usually ready by the time you click Convert instead of stalling on first use.

### Fixed
- The cover preview now shows the image exactly as it will be embedded (letterboxed on white for non-square images) instead of a cropped square.
- A corrupt or unreadable cover image is caught the moment you add it, with a clear message, instead of failing at the end of a conversion.
- Files with an identical size and duration but different names (e.g. fixed-length blocks) are no longer wrongly skipped as duplicates.
- "Skipped file" notices now stay until dismissed, so they aren't missed in a large drop.
- The click-to-browse dialog now filters to supported audio and image types.
- Each file row now shows its duration on mobile too.
- A compressed file downloads as "<name> (compressed).m4b" so it doesn't collide with the original in the same folder.
- Raised the contrast of muted helper text in dark mode to meet WCAG AA.

---

## [1.4.2] — 2026-09-02

### Fixed
- Chapter titles now fall back to the file name when a set of files all share the same embedded title tag (common with MP3 audiobooks), instead of producing a list of identically-named chapters. A unique per-file embedded title is still used when it's present.
- The offline claim is now accurate: the comparison table and FAQ describe the tool as needing no server per conversion and being cached best-effort by your browser, rather than implying a guaranteed offline install.

### Added
- Each file row now shows its filename beneath the chapter title (when they differ), plus a pencil cue and a "click a title to rename" hint so inline editing is discoverable.

---

## [1.4.1] — 2026-09-02

### Fixed
- Output M4B files are now tagged as an **Audiobook** (media type) with gapless playback, so players shelve them under audiobooks and remember the resume position instead of treating them as music. Applies to both the converter and the M4B compressor.
- The "your audiobook is ready" card is now cleared when you change files, metadata, cover, or bitrate after a conversion — previously it could keep offering a download whose filename no longer matched the tags inside the file.
- The year field no longer pre-fills with the current year (which stamped older books with a wrong release date). It starts empty, with the current year shown only as a placeholder hint.
- Privacy policy corrected: the FFmpeg core is served from mp3tom4b's own domain (not a third-party CDN), and the optional online metadata lookup (iTunes / Open Library, located outside the EU) is now disclosed.

### Added
- A warning before closing the tab or navigating away while a conversion or compression is running, so long jobs aren't lost by accident.
- The homepage now links to the format-specific converter pages (FLAC, WAV, M4A, OGG, Opus).

### Changed
- The "Shrink an existing M4B" tab now shows its own how-it-works steps instead of the build-from-files steps.
- Accessibility: drop zones expose a button role and progress bars expose a proper progressbar role with value.

---

## [1.4.0] — 2026-08-25

### Added
- **Compress an existing M4B** — a new mode on the `/compress-m4b` page that shrinks a finished M4B (or M4A) audiobook by re-encoding its audio to a lower bitrate, while keeping its chapters, cover art, and metadata intact. Drop a file to see its duration, chapter count, cover, and current bitrate, pick a target bitrate, and get an estimated output size with the expected space saving ("about 50% smaller").
- Mode toggle on the compress page — "Shrink an existing M4B" (default) and "Build from separate files".
- A "Compress" link in the site header, and a callout on the homepage, pointing to the new compressor.

### Changed
- The `/compress-m4b` page now serves both building a compact M4B from separate files and shrinking an existing one.
- Compression is blocked when the chosen bitrate is not lower than the file's current bitrate, so you can't accidentally re-encode without shrinking.

---

## [1.3.0] — 2026-04-27

### Added
- Drop zone now accepts audio files **and** cover images in a single drop. The right files go to the right place automatically.
- Folder drop support — drop an audiobook folder and the tool flattens it, picks audio files, and uses the best image inside as the cover.
- Best-cover selection rules — when multiple images are dropped, the file named `cover.*` / `folder.*` / `front.*` wins (then largest file size as tiebreak).
- Dismissible drop notices ("Used X as cover", "Cover already set", "N files skipped") that auto-dismiss after 6 seconds.

### Changed
- Drop zone hint updated to "Drop audio files + cover image, or click to browse" with format list including JPG and PNG.
- Cover preview badge now distinguishes "from drop" (image dropped alongside audio) from "from audio file" (extracted from embedded tags).

---

## [1.2.1] — 2026-04-27

### Fixed
- Cover thumbnails in the "Verify metadata → Look up online" panel no longer render as broken-image icons. The fix preserves the strict cross-origin isolation needed for the conversion pipeline.

---

## [1.2.0] — 2026-04-27

### Added
- Estimated time remaining displayed during conversion, based on observed encoding speed.
- Custom output filename input on the download card — override the auto-generated `{Author} - {Title}.m4b` pattern with a click-to-reset.
- Inline chapter title editing improvements: keyboard navigation (Arrow/Enter to next, Shift+Enter/ArrowUp to previous), per-row "reset to original" button, sharper focus state.
- First-time experience hint on the empty drop zone — short explainer of what M4B is and what to expect, with a link to the FAQ.
- Higher bitrate options (192 kbps and 256 kbps) for users converting music or high-quality audio content.
- Smart default bitrate based on source files — bumps suggested bitrate when inputs are lossless or above 256 kbps and the genre isn't audiobook.
- Estimated output file size preview that updates with bitrate changes ("~340 MB at 64 kbps").
- Embedded metadata extraction — title, author, narrator, year, genre, and embedded cover art are auto-filled from the first dropped file's tags when fields are still empty.
- Per-file embedded chapter title is used as the initial chapter name when present, falling back to filename otherwise.

### Changed
- Dark mode now activates correctly based on operating-system preference (previously the dark theme never engaged).
- Footer text contrast raised in dark mode for readability.

---

## [1.1.0] — 2026-04-27

### Added
- Five sister landing pages with format-specific copy and FAQ schema: `/flac-to-m4b`, `/wav-to-m4b`, `/m4a-to-m4b`, `/ogg-to-m4b`, `/opus-to-m4b`.
- "Verify metadata → Look up online" — search audiobook metadata via iTunes Search, with automatic fallback to Open Library when no iTunes match is found. Only the title, author, and narrator are sent over the network; never audio files. Verified fields are tagged with a "from iTunes" / "from Open Library" badge.
- Cover image fetched from an iTunes match can be applied to the audiobook with one click.
- Mixed-album warning that flags when dropped files appear to belong to different audiobooks based on their `album` tags.
- Duplicate-file detection on drop — files with identical size + duration are skipped silently and the existing matching row briefly flashes to show what matched.
- Natural-order file sorting (Chapter 2 before Chapter 10) with A→Z / Z→A sort buttons; manual drag-to-reorder switches to "custom" order and stops auto-sorting.
- "How it works" and "Why MP3 to M4B" explainer sections on the homepage for SEO and reassurance.
- Initial Vitest test suite (82 tests across nine files) covering chapter generation, file validation, metadata extraction, image resize, bitrate logic, and ETA formatting.

### Changed
- Sitemap updated to include all five new sister landing pages.

---

## [1.0.0] — 2026-04-26

### Added
- Initial public release of mp3tom4b.com.
- Drag-and-drop input for MP3, M4A, WAV, FLAC, OGG, and Opus files. Click-to-browse fallback.
- File list with drag-to-reorder (each file becomes one chapter, in list order).
- Auto-generated chapter titles from filenames, editable inline.
- Per-file remove button.
- Audiobook metadata form: title, author, narrator, year, genre.
- Cover image upload with auto-resize to 1200×1200 JPEG.
- Bitrate selector (64 / 96 / 128 kbps).
- Convert button with multi-stage progress bar (loading ffmpeg, decoding, encoding, muxing, finalizing).
- M4B download with auto-generated `{Author} - {Title}.m4b` filename.
- Reset / "Start over" button after download.
- About, FAQ, and Privacy pages.
- Open Graph + Twitter Card metadata, JSON-LD `SoftwareApplication` and `FAQPage` schema, sitemap, robots.txt.
- Privacy-respecting Vercel Analytics (cookieless).
- Header with navigation, footer with privacy badge and KvK details.
- Dark / light theming (initial implementation; a later release fixed activation).
- Open-source repository on GitHub under MIT license.
