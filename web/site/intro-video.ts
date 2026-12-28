// Landing intro video: shows a still until clicked, so YouTube (and its cookies) loads only for people who
// press play. Uses youtube-nocookie.com. The page sends no referrer, but YouTube's player needs one, so the
// frame sets its own policy.
const box = document.getElementById('introVideo')
box?.addEventListener(
  'click',
  () => {
    const frame = document.createElement('iframe')
    frame.src = `https://www.youtube-nocookie.com/embed/${box.dataset.id}?autoplay=1&rel=0`
    frame.title = 'Callgeist intro video'
    frame.allow = 'autoplay; encrypted-media; picture-in-picture; fullscreen'
    frame.allowFullscreen = true
    frame.referrerPolicy = 'strict-origin-when-cross-origin'
    box.replaceChildren(frame)
    box.classList.add('playing')
    box.removeAttribute('aria-label')
  },
  { once: true },
)
