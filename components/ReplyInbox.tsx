import type { ReplyRow } from '@/lib/client/types';
import { channelName, formatPhone, formatTime } from '@/lib/client/format';
import { Empty } from './Feedback';

export function ReplyInbox({ replies }: { replies: ReplyRow[] }) {
  return (
    <section className="panel" aria-labelledby="inbox-title" data-testid="inbox">
      <div className="section-title">
        <h2 id="inbox-title">Suggested reply inbox</h2>
        <span className="muted">{replies.length} {replies.length === 1 ? 'reply' : 'replies'}</span>
      </div>
      {replies.length === 0 ? (
        <Empty title="No replies yet">A tap on a chip arrives as a message.received webhook with the chip text. A typed reply word arrives the same way.</Empty>
      ) : (
        <ul className="tl-list">
          {replies.map((reply) => (
            <li key={reply.id} className="tl-item" data-testid="reply">
              <div className="tl-top">
                <strong>{formatPhone(reply.from)}</strong>
                <span className="chan">{channelName(reply.channel)}</span>
                <time className="muted" dateTime={reply.receivedAt}>
                  {formatTime(reply.receivedAt)}
                </time>
              </div>
              <p className="msg-body" data-testid="reply-text">
                {reply.text}
              </p>
              <div className="tl-chips">
                {reply.optOut ? (
                  <span className="pill bad" data-testid="reply-match">
                    Opted out
                  </span>
                ) : reply.optIn ? (
                  <span className="pill good" data-testid="reply-match">
                    Opted back in
                  </span>
                ) : reply.actionLabel ? (
                  <span className="pill good" data-testid="reply-match">
                    Matched {reply.actionLabel}
                    {reply.via === 'keyword' ? ' by reply word' : ' by chip text'}
                  </span>
                ) : (
                  <span className="pill" data-testid="reply-match">
                    Free text
                  </span>
                )}
                {reply.templateName && <span className="muted">Answer to {reply.templateName}</span>}
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
