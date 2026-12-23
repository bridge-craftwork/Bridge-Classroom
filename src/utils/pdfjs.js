// pdf.js for the stage (the students' view and the presenter), loaded on first
// use. The LEGACY build: pdfjs-dist 5's standard build calls Promise.try and
// Promise.withResolvers, which only Chrome 128+ and Safari 18.2+ have, so an
// older iPad or Mac showed "Couldn't show this page" for every PDF. The legacy
// build carries its own polyfills, and its worker must be the legacy one too.

let loading = null

export function loadPdfjs() {
  if (!loading) {
    loading = import('pdfjs-dist/legacy/build/pdf.mjs')
      .then((pdfjs) => {
        pdfjs.GlobalWorkerOptions.workerSrc = new URL('pdfjs-dist/legacy/build/pdf.worker.min.mjs', import.meta.url).toString()
        return pdfjs
      })
      .catch((e) => { loading = null; throw e })
  }
  return loading
}
