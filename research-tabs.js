const tabList = document.querySelector('.research-tabs');
const tabs = Array.from(tabList.querySelectorAll('button'));
const panels = tabs.map(tab => document.getElementById(tab.getAttribute('aria-controls')));

tabList.setAttribute('role', 'tablist');
tabList.setAttribute('aria-label', 'Research areas');

tabs.forEach((tab, index) => {
  tab.setAttribute('role', 'tab');
  panels[index].setAttribute('role', 'tabpanel');
  panels[index].setAttribute('aria-labelledby', tab.id);
});

let activeResearchTab;

function selectResearchTab(index, { focus = false, updateUrl = false } = {}) {
  tabs.forEach((tab, position) => {
    const selected = position === index;
    tab.setAttribute('aria-selected', String(selected));
    tab.tabIndex = selected ? 0 : -1;
    const panel = panels[position];
    panel.hidden = !selected;
  });
  if (activeResearchTab !== index) {
    panels[activeResearchTab]?.querySelectorAll('video[autoplay]').forEach(video => video.pause());
    panels[index].querySelectorAll('video[autoplay]').forEach(video => {
      video.play().catch(() => {});
    });
    activeResearchTab = index;
  }
  if (focus) tabs[index].focus();
  if (updateUrl) history.replaceState(null, '', '#' + panels[index].id);
}

tabs.forEach((tab, index) => {
  tab.addEventListener('click', () => selectResearchTab(index, { updateUrl: true }));
  tab.addEventListener('keydown', event => {
    const positions = {
      ArrowRight: (index + 1) % tabs.length,
      ArrowLeft: (index - 1 + tabs.length) % tabs.length,
      Home: 0,
      End: tabs.length - 1,
    };
    if (!Object.hasOwn(positions, event.key)) return;
    event.preventDefault();
    selectResearchTab(positions[event.key], { focus: true, updateUrl: true });
  });
});

function selectResearchTabFromUrl() {
  const index = panels.findIndex(panel => '#' + panel.id === location.hash);
  selectResearchTab(Math.max(0, index));
}

selectResearchTabFromUrl();
tabList.hidden = false;
window.addEventListener('hashchange', selectResearchTabFromUrl);

const previews = document.querySelectorAll('.research-preview[data-src]');

function preparePreview(video) {
  if (video.hasAttribute('src')) return;
  video.src = video.dataset.src;
  video.controls = true;
}

const resumeOnScroll = new WeakSet();
const observer = 'IntersectionObserver' in window ? new IntersectionObserver(entries => {
  for (const { target: video, isIntersecting, intersectionRatio } of entries) {
    if (isIntersecting && intersectionRatio >= 0.15) {
      const shouldPlay = !video.hasAttribute('src') || resumeOnScroll.delete(video);
      preparePreview(video);
      if (shouldPlay) video.play().catch(() => {});
    } else if (!video.paused) {
      resumeOnScroll.add(video);
      video.pause();
    }
  }
}, { threshold: 0.15 }) : null;

for (const video of previews) {
  if (observer) observer.observe(video);
  else preparePreview(video);
}

if (observer) {
  const posterObserver = new IntersectionObserver(entries => {
    for (const { target: video, isIntersecting } of entries) {
      if (!isIntersecting) continue;
      if (video.dataset.poster) video.poster = video.dataset.poster;
      posterObserver.unobserve(video);
    }
  }, { rootMargin: '120px 0px' });
  previews.forEach(video => posterObserver.observe(video));
}

// Horizontal drag-to-scroll and button navigation for galleries.
document.querySelectorAll('.vla-demos, .simulation-demos').forEach(track => {
  let isDown = false;
  let startX = 0;
  let startScroll = 0;

  track.addEventListener('pointerdown', e => {
    if (e.target.closest('button, a')) return;
    isDown = true;
    startX = e.clientX;
    startScroll = track.scrollLeft;
    track.classList.add('is-dragging');
  });

  window.addEventListener('pointermove', e => {
    if (!isDown) return;
    track.scrollLeft = startScroll - (e.clientX - startX);
  });

  const endDrag = () => {
    if (!isDown) return;
    isDown = false;
    track.classList.remove('is-dragging');
  };
  window.addEventListener('pointerup', endDrag);
  window.addEventListener('pointercancel', endDrag);

  const bar = track.previousElementSibling;
  if (bar && bar.classList.contains('gallery-bar')) {
    bar.querySelectorAll('.gallery-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        const dir = Number(btn.dataset.dir || 1);
        const step = Math.max(320, track.clientWidth * 0.72);
        track.scrollBy({ left: dir * step, behavior: 'smooth' });
      });
    });
  }
});
