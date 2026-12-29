'use client';

import { LIMITS } from '@/src/limits';
import { type ActionDraft, blankAction, blankCard, type CardDraft, type Draft, EXAMPLE_LIST, exampleDraft, ownValue } from './editor';
import { Radios, SelectField, TextArea, TextField } from './Field';

interface ActionRowProps {
  action: ActionDraft;
  index: number;
  name: string;
  onChange: (action: ActionDraft) => void;
  onRemove: () => void;
}

// One action: a suggested reply, a link or a call. The first four are the chips Sent shows on RCS.
function ActionRow({ action, index, name, onChange, onRemove }: ActionRowProps) {
  const position = index + 1;
  const retype = (type: ActionDraft['type']) => {
    if (type === action.type) return;
    if (type === 'reply') onChange({ uid: action.uid, type: 'reply', label: action.label });
    else if (type === 'url') onChange({ uid: action.uid, type: 'url', label: action.label, url: '' });
    else onChange({ uid: action.uid, type: 'call', label: action.label, phone: '' });
  };
  return (
    <li className="action-row" data-testid="action-row">
      <div className="row-grid">
        <SelectField
          label={`${name} type`}
          value={action.type}
          options={[
            { value: 'reply', label: 'Suggested reply' },
            { value: 'url', label: 'Open a link' },
            { value: 'call', label: 'Call a number' },
          ]}
          onChange={retype}
        />
        <TextField label={`${name} label`} value={action.label} maxLength={80} onChange={(label) => onChange({ ...action, label })} hint={`${action.label.length} of ${LIMITS.buttonLabelChars} characters`} />
        {action.type === 'url' && <TextField label={`${name} link`} type="url" inputMode="url" value={action.url} placeholder="https://example.com/track" onChange={(url) => onChange({ ...action, url })} />}
        {action.type === 'call' && <TextField label={`${name} number`} type="tel" inputMode="tel" value={action.phone} placeholder="+12125550142" onChange={(phone) => onChange({ ...action, phone })} />}
        {action.type === 'reply' && <TextField label={`${name} reply word for SMS`} value={action.keyword ?? ''} maxLength={20} placeholder="Taken from the label" hint="What a person types on SMS, where there is no chip" onChange={(keyword) => onChange({ ...action, keyword })} />}
      </div>
      <div className="row-foot">
        {position <= LIMITS.rcsChips ? <span className="badge">Chip {position}</span> : <span className="badge">Text only</span>}
        <button type="button" className="link-button" onClick={onRemove}>
          Remove {name.toLowerCase()}
        </button>
      </div>
    </li>
  );
}

interface Props {
  draft: Draft;
  // The variables the text uses now, in order.
  names: string[];
  onChange: (draft: Draft) => void;
}

function Picture({ url, alt, onUrl, onAlt, prefix }: { url: string; alt: string; onUrl: (value: string) => void; onAlt: (value: string) => void; prefix: string }) {
  return (
    <details className="more-fields" open={url !== '' || alt !== ''}>
      <summary>{prefix} picture (optional)</summary>
      <div className="row-grid">
        <TextField label={`${prefix} picture address`} type="url" inputMode="url" value={url} placeholder="https://example.com/images/roastery.jpg" onChange={onUrl} hint="Carried as a link in the text" />
        <TextField label={`${prefix} picture description`} value={alt} onChange={onAlt} />
      </div>
    </details>
  );
}

export function Composer({ draft, names, onChange }: Props) {
  const set = (patch: Partial<Draft>) => onChange({ ...draft, ...patch });
  const setCard = (index: number, patch: Partial<CardDraft>) => set({ cards: draft.cards.map((card, at) => (at === index ? { ...card, ...patch } : card)) });

  return (
    <div className="stack" data-testid="composer">
      <fieldset className="example-row">
        <legend className="sr-only">Start from an example</legend>
        <span className="muted" aria-hidden="true">
          Start from
        </span>
        {EXAMPLE_LIST.map((example) => (
          <button key={example.key} type="button" className="btn btn-ghost btn-sm" onClick={() => onChange(exampleDraft(example.key))}>
            {example.label}
          </button>
        ))}
      </fieldset>

      <Radios
        legend="Message type"
        name="kind"
        value={draft.kind}
        options={[
          { value: 'card', label: 'Card', hint: 'One title, text, footer and up to ten actions' },
          { value: 'carousel', label: 'Carousel', hint: `${LIMITS.carouselMinCards} to ${LIMITS.carouselMaxCards} cards that each carry one action` },
        ]}
        onChange={(kind) => set({ kind })}
      />

      <div className="row-grid">
        <TextField label="Template name" value={draft.name} onChange={(name) => set({ name })} maxLength={300} hint="Shown in Sent. Cannot start with sent_" />
        <SelectField
          label="Category"
          value={draft.category}
          options={[
            { value: 'UTILITY', label: 'Utility' },
            { value: 'MARKETING', label: 'Marketing' },
          ]}
          onChange={(category) => set({ category })}
        />
      </div>
      <TextField label="Title" value={draft.title} onChange={(title) => set({ title })} maxLength={200} hint={`Sent puts it in front of the RCS text. ${draft.title.length} of ${LIMITS.headerChars} characters`} />

      {draft.kind === 'card' ? (
        <>
          <TextArea label="Description" value={draft.description} onChange={(description) => set({ description })} rows={4} hint="Write {{name}} where a value goes, such as {{firstName}}" testId="description" />
          <Picture prefix="Card" url={draft.pictureUrl} alt={draft.pictureAlt} onUrl={(pictureUrl) => set({ pictureUrl })} onAlt={(pictureAlt) => set({ pictureAlt })} />
          <fieldset className="actions-field">
            <legend>Actions</legend>
            <p className="muted">The first {LIMITS.rcsChips} become suggestion chips on RCS. Every action is also written into the SMS text.</p>
            <ol className="rows">
              {draft.actions.map((action, index) => (
                <ActionRow key={action.uid} action={action} index={index} name={`Action ${index + 1}`} onChange={(next) => set({ actions: draft.actions.map((entry, at) => (at === index ? next : entry)) })} onRemove={() => set({ actions: draft.actions.filter((_, at) => at !== index) })} />
              ))}
            </ol>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => set({ actions: [...draft.actions, blankAction()] })}>
              Add an action
            </button>
          </fieldset>
        </>
      ) : (
        <>
          <TextArea label="Introduction" value={draft.intro} onChange={(intro) => set({ intro })} rows={3} hint="Optional. Written above the cards" />
          <fieldset className="actions-field">
            <legend>Cards</legend>
            <p className="muted">Each card is a numbered block of text. The action of each of the first {LIMITS.rcsChips} cards becomes a chip.</p>
            <ol className="rows">
              {draft.cards.map((card, index) => (
                <li key={card.uid} className="card-row" data-testid="card-row">
                  <h3>Card {index + 1}</h3>
                  <TextField label={`Card ${index + 1} title`} value={card.title} onChange={(title) => setCard(index, { title })} maxLength={200} />
                  <TextArea label={`Card ${index + 1} description`} value={card.description} onChange={(description) => setCard(index, { description })} rows={2} />
                  <Picture prefix={`Card ${index + 1}`} url={card.pictureUrl} alt={card.pictureAlt} onUrl={(pictureUrl) => setCard(index, { pictureUrl })} onAlt={(pictureAlt) => setCard(index, { pictureAlt })} />
                  {card.action ? (
                    <ol className="rows">
                      <ActionRow action={card.action} index={index} name={`Card ${index + 1} action`} onChange={(action) => setCard(index, { action })} onRemove={() => setCard(index, { action: null })} />
                    </ol>
                  ) : (
                    <button type="button" className="btn btn-ghost btn-sm" onClick={() => setCard(index, { action: blankAction() })}>
                      Add an action to card {index + 1}
                    </button>
                  )}
                  <button type="button" className="link-button" onClick={() => set({ cards: draft.cards.filter((_, at) => at !== index) })}>
                    Remove card {index + 1}
                  </button>
                </li>
              ))}
            </ol>
            <button type="button" className="btn btn-ghost btn-sm" disabled={draft.cards.length >= LIMITS.carouselMaxCards} onClick={() => set({ cards: [...draft.cards, blankCard()] })}>
              Add a card
            </button>
          </fieldset>
        </>
      )}

      <TextField label="Footer" value={draft.footer} onChange={(footer) => set({ footer })} maxLength={200} hint={`Optional. Sent puts it after the RCS text. ${draft.footer.length} of ${LIMITS.footerChars} characters`} />

      <fieldset className="actions-field">
        <legend>Values</legend>
        {names.length === 0 ? (
          <p className="muted">No variables yet. Write {'{{firstName}}'} in the text to add one.</p>
        ) : (
          <div className="row-grid">
            {names.map((name) => (
              <TextField key={name} label={`Sample for ${name}`} value={ownValue(draft.samples, name) ?? ''} onChange={(sample) => set({ samples: { ...draft.samples, [name]: sample } })} hint="Shown in the preview and to the reviewer" />
            ))}
          </div>
        )}
      </fieldset>
    </div>
  );
}
