import SentDm from '@sentdm/sentdm';
import {
  createMemoryStore,
  createSender,
  createSent,
  defineCard,
  hasErrors,
  renderRcs,
  renderSms,
  validate,
} from 'rcs-rich-cards';

// One definition: the RCS card and the SMS text that goes out when RCS cannot deliver.
const card = defineCard({
  name: 'Tasting reminder',
  title: 'Tasting tomorrow at 10:00',
  description:
    'Hi {{firstName}}, this is a reminder of your coffee tasting at the Harbor Street ' +
    'roastery tomorrow at 10:00. Please confirm that you can come.',
  footer: 'Harbor Coffee Roasters',
  actions: [
    { type: 'reply', label: 'Confirm', keyword: 'CONFIRM' },
    { type: 'reply', label: 'Reschedule', keyword: 'RESCHEDULE' },
    { type: 'url', label: 'Get directions', url: 'https://example.com/directions' },
  ],
  variables: { firstName: 'Maya' },
});

const issues = validate(card);
if (hasErrors(issues)) {
  throw new Error(issues.map((issue) => `${issue.path}: ${issue.message}`).join('\n'));
}
console.log(renderRcs(card).chips.map((chip) => chip.label));
console.log(renderSms(card).text);

// Publish it as a Sent template, then send it. Leaving the channel out lets Sent fall
// back to SMS by itself.
const client = new SentDm({ apiKey: process.env.SENT_DM_API_KEY, maxRetries: 0 });
const sender = createSender({
  sent: createSent(client),
  store: createMemoryStore(),
  sandbox: process.env.SENT_SANDBOX === 'true',
});
const template = await sender.publish(card);
const send = await sender.send({
  requestId: crypto.randomUUID(),
  templateId: template.id,
  to: '+12125550142',
  mode: 'auto',
  values: { firstName: 'Maya' },
});
console.log(send.state, send.attempts);
