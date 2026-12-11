// Tests assert the Russian source strings; pin the locale before rendering.
try {
  localStorage.setItem('instanal.locale', 'ru');
} catch {
  // jsdom always provides localStorage; ignore exotic environments.
}

export {};
