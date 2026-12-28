// Landing intro video: shows YouTube's thumbnail until clicked, so YouTube (and its cookies) loads only for people who
// press play. Uses youtube-nocookie.com. The page sends no referrer, but YouTube's player needs one, so the
// frame sets its own policy. The hero's "Watch the intro" link scrolls down and starts it.
const box = document.getElementById('introVideo')

function play() {
  if (!box || box.classList.contains('playing')) return
  const frame = document.createElement('iframe')
  frame.src = `https://www.youtube-nocookie.com/embed/${box.dataset.id}?autoplay=1&rel=0`
  frame.title = 'Callgeist intro video'
  frame.allow = 'autoplay; encrypted-media; picture-in-picture; fullscreen'
  frame.allowFullscreen = true
  frame.referrerPolicy = 'strict-origin-when-cross-origin'
  box.replaceChildren(frame)
  box.classList.add('playing')
  box.removeAttribute('aria-label')
}

box?.addEventListener('click', play)
document.getElementById('watchIntro')?.addEventListener('click', (event) => {
  event.preventDefault()
  box?.scrollIntoView({ behavior: 'smooth', block: 'center' })
  play()
})
