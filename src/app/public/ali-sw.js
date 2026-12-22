// Ali Charts: a service worker only for alert notifications (an iPhone shows them from the app added to the Home Screen through one).
// No fetch handler: nothing is cached, the page always loads fresh.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));
self.addEventListener('notificationclick', e => {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(list => list[0] ? list[0].focus() : self.clients.openWindow('./')));
});
