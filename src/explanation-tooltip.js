const HOVER_DELAY_MS = 150;

/** Keep explanations opt-in, without the operating system's tooltip delay. */
export function createExplanationTooltip({ input, getContent, desktop }) {
  const native = desktop?.showExplanation && desktop?.hideExplanation;
  let timer;
  let open = false;
  let hovered = false;
  let requestRevision = 0;
  let tooltip;

  if (!native) {
    tooltip = document.createElement('div');
    tooltip.className = 'ep-explanation-tooltip';
    tooltip.hidden = true;
    tooltip.setAttribute('aria-hidden', 'true');
    document.body.append(tooltip);
  }

  function hide() {
    requestRevision++;
    clearTimeout(timer);
    timer = undefined;
    hovered = false;
    open = false;
    if (tooltip) tooltip.hidden = true;
    // The main process also hides on navigation; a departing renderer may no
    // longer be an authorised IPC sender when this best-effort cleanup arrives.
    if (native) desktop.hideExplanation().catch(() => {});
  }

  function show() {
    timer = undefined;
    const content = getContent();
    if (!hovered || !input.matches(':hover') || !content || document.hidden) return;
    const { x, y, width, height, top, bottom } = input.getBoundingClientRect();
    open = true;
    if (native) {
      const revision = ++requestRevision;
      desktop
        .showExplanation({ x, y, width, height })
        .then((accepted) => {
          if (revision === requestRevision && accepted === false) open = false;
        })
        .catch((error) => {
          if (revision === requestRevision) open = false;
          console.error('Could not show the explanation:', error);
        });
      return;
    }
    const answer = document.createElement('div');
    answer.className = 'ep-explanation-answer';
    answer.textContent = content.answer;
    const text = document.createElement('div');
    text.textContent = content.explanation;
    tooltip.replaceChildren(answer, text);
    tooltip.hidden = false;
    const bounds = tooltip.getBoundingClientRect();
    const left = Math.max(8, Math.min(x, window.innerWidth - bounds.width - 8));
    const below = bottom + 6;
    tooltip.style.left = `${left}px`;
    tooltip.style.top = `${Math.max(8, below + bounds.height <= window.innerHeight - 8 ? below : top - bounds.height - 6)}px`;
  }

  function schedule(event) {
    if (event.pointerType === 'touch') return;
    hovered = true;
    if (open || timer !== undefined || !getContent()) return;
    timer = setTimeout(show, HOVER_DELAY_MS);
  }

  input.addEventListener('pointerenter', schedule);
  input.addEventListener('pointermove', schedule);
  input.addEventListener('pointerleave', hide);
  input.addEventListener('blur', hide);
  window.addEventListener('blur', hide);
  window.addEventListener('resize', () => {
    hide();
    // Native resizing can arrive just after pointerenter. If the pointer is
    // still over the answer, restart the short delay for its new position.
    if (input.matches(':hover')) schedule({ pointerType: 'mouse' });
  });
  document.addEventListener('visibilitychange', hide);
  return { hide };
}
