Annotation adds Codex-style inline text annotations to Paseo agent conversations. Select text anywhere in a session, attach an optional comment, accumulate multiple numbered annotations, and submit all of them together with your next message.

## How it works

On Paseo desktop and web, selecting text in an agent conversation opens a floating action pill with Add to chat and Quick add. Choosing Add to chat opens an inline comment bar above the selection. Confirmed annotations stay highlighted in the transcript with numbered badges that can be clicked to edit or remove individual comments.

Every annotation for an agent is bundled into a single composer attachment snapshot and mirrored in a composer pill above the input box. Clicking the pill opens a popover listing all numbered quotes and comments with inline edit, delete, clear, and insert-as-text controls. Submitting your prompt sends the formatted annotations to the agent and clears the queue automatically.

On mobile and native layouts where browser text selection is unavailable, the Annotate composer pill opens a sheet where you can pick recent assistant paragraphs or paste text and attach comments manually.

## Setup and requirements

Requires Paseo daemon and app version 0.19.0 or later. No external accounts, tokens, or extra configuration are required.

## Capabilities, data, and limits

- Registers a composer attachment source, a composer pill popover per live agent, an agent panel, the `/annotate` slash command, and Command Center actions in agent context.
- Keeps annotations in memory on the client and mirrors them to the local plugin daemon subprocess for attachment search. No data is sent to any external service.
- Clears stored annotations automatically when a prompt is submitted, when the attachment chip is dismissed from the composer, or when the agent is archived.
- Inline DOM highlights and floating selection controls run on web and desktop clients only and do not mutate React-managed transcript nodes. Highlights re-anchor by surrounding text context if a tab is switched and remounted.
