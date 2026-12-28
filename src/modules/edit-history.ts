// Keep each field's local revisions independent of Zotero's autosave cycle.
export class EditHistory {
  private readonly past: string[] = [];
  private readonly future: string[] = [];
  private lastInput = "";
  private lastTime = 0;

  constructor(private current: string) {}

  get canUndo() {
    return this.past.length > 0;
  }

  get canRedo() {
    return this.future.length > 0;
  }

  record(value: string, inputType = "", now = Date.now()) {
    if (value === this.current) return;
    const typing = [
      "insertText",
      "deleteContentBackward",
      "deleteContentForward",
    ].includes(inputType);
    if (!typing || inputType !== this.lastInput || now - this.lastTime > 500) {
      this.past.push(this.current);
      if (this.past.length > 50) this.past.shift();
    }
    this.current = value;
    this.lastInput = inputType;
    this.lastTime = now;
    this.future.length = 0;
  }

  step(redo: boolean) {
    const from = redo ? this.future : this.past;
    const to = redo ? this.past : this.future;
    const value = from.pop();
    if (value === undefined) return;
    to.push(this.current);
    this.current = value;
    this.lastInput = "";
    return value;
  }
}
