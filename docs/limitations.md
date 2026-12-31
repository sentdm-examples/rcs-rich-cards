# Limitations

These are facts about the Sent product and the RCS channel that shape what a card can be. Each is stated in the Sent docs.

- Sent delivers RCS as text plus suggestion chips.
- Rich cards and carousel cards are part of the RCS standard and are not yet available through Sent. A carousel of the RCS standard holds up to 10 rich cards, and Sent does not currently send carousel messages. This library composes a card or a carousel into one text with chips.
- The first four template buttons become suggestion chips on RCS. A chip label is cut at 25 characters.
- Every RCS message carries a STOP chip that Sent adds. A tap on it opts the contact out on every channel.
- RCS needs an RCS agent that the carriers approve. `GET /v3/channels` reports it in `data.rcs`: `null` when none was requested, otherwise an object with a `status` and, until it is live, a `reason_code` and a `reason`. RCS can be sent once the status is `ACTIVE`.
- RCS availability is a property of each recipient. A recipient needs an RCS capable handset and carrier support in their region.
- On RCS the header is put in front of the text and the footer after it. Neither exists on SMS, where the shared body is the whole message.
- Buttons do not exist on SMS. A button is a link, a number or a reply word written into the text.
- A media header (image, video, gif or document) is left out on RCS and on SMS.
- Template approval is per channel. A template approved for SMS is not usable on RCS until it is approved there.
- A pinned channel never falls back to another channel. A `channel` list is a broadcast: each entry creates a separate message for each recipient.
- A free-form send (`text` instead of `template`) needs an open conversation with the contact on SMS, on RCS and with automatic routing.
- A long SMS fallback is split into segments, and each segment is billed as a message. A character outside GSM-7 switches the whole text to Unicode. One segment holds 70 UTF-16 units. Longer texts fit up to 67 units per segment. An emoji such as 😀 takes two units and stays in one segment, so 67 of them need three segments.
- A template header holds at most 60 characters and one variable, a footer holds at most 60 characters and no variable, the SMS body at most 1024 characters and the RCS body at most 3072 characters.
- At most 10 buttons per template, of which 2 can be links and 1 a call. Only the first four are chips.
- The body of a message webhook is cut at 3072 characters.
- Sent reads a keyword only when the whole trimmed text equals it, in any case. `STOP`, `CANCEL`, `UNSUBSCRIBE`, `QUIT`, `END`, `START`, `UNSTOP`, `SUBSCRIBE`, `HELP` and `INFO` are answered by Sent, so they cannot be reply words.
- Opt out is per contact, not per channel.

Related: [send an RCS card](how-do-i-send-an-rcs-card.md), [build a carousel](how-do-i-build-a-carousel.md), [SMS fallback](how-do-i-fall-back-to-sms-when-rcs-is-not-available.md), [FAQ](faq.md)
