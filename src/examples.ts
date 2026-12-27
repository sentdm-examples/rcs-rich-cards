// Three definitions for a fictional coffee roaster. The console loads them into the composer, the tests and the demo use them, and they are the
// examples of the README.

import { defineCard, defineCarousel } from './model.ts';

export const shippedCard = defineCard({
  name: 'Harbor Coffee order shipped',
  title: 'Your order has shipped',
  description: 'Hi {{firstName}}, your Harbor Coffee order {{orderNumber}} is on its way and should arrive by {{arrivalDate}} at your door.',
  footer: 'Harbor Coffee Roasters',
  actions: [
    { type: 'url', label: 'Track order', url: 'https://example.com/track' },
    { type: 'reply', label: 'Reschedule', keyword: 'RESCHEDULE' },
    { type: 'call', label: 'Call support', phone: '+12125550142' },
  ],
  variables: { firstName: 'Maya', orderNumber: '#4821', arrivalDate: 'Thursday' },
  category: 'UTILITY',
});

export const reminderCard = defineCard({
  name: 'Harbor Coffee tasting reminder',
  title: 'Tasting tomorrow at 10:00',
  description: 'Hi {{firstName}}, this is a reminder of your coffee tasting at the Harbor Street roastery tomorrow at 10:00. Please confirm that you can come.',
  picture: { url: 'https://example.com/images/roastery.jpg', alt: 'The roastery tasting room' },
  footer: 'Harbor Coffee Roasters',
  actions: [
    { type: 'reply', label: 'Confirm', keyword: 'CONFIRM' },
    { type: 'reply', label: 'Reschedule', keyword: 'RESCHEDULE' },
    { type: 'url', label: 'Get directions', url: 'https://example.com/directions' },
  ],
  variables: { firstName: 'Maya' },
  category: 'UTILITY',
});

export const roastsCarousel = defineCarousel({
  name: 'Harbor Coffee weekly roasts',
  title: 'This week at Harbor Coffee',
  intro: 'Hi {{firstName}}, three beans are fresh this week. Tap a chip or reply with the word for the one you want.',
  cards: [
    {
      title: 'Ethiopia Yirgacheffe',
      description: 'Floral and bright, with notes of jasmine and lemon. 250 g, $14.',
      picture: { url: 'https://example.com/images/ethiopia.jpg', alt: 'A bag of Ethiopia Yirgacheffe' },
      action: { type: 'reply', label: 'Order Ethiopia', keyword: 'ETHIOPIA' },
    },
    {
      title: 'Colombia Huila',
      description: 'Sweet and round, with notes of caramel and red apple. 250 g, $13.',
      action: { type: 'reply', label: 'Order Colombia', keyword: 'COLOMBIA' },
    },
    {
      title: 'Sumatra Mandheling',
      description: 'Deep and earthy, with notes of cocoa and cedar. 250 g, $13.',
      action: { type: 'reply', label: 'Order Sumatra', keyword: 'SUMATRA' },
    },
  ],
  footer: 'Harbor Coffee Roasters',
  variables: { firstName: 'Maya' },
  category: 'MARKETING',
});

export const EXAMPLES = { shipped: shippedCard, reminder: reminderCard, roasts: roastsCarousel } as const;
