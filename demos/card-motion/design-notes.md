# Card movement prototype

Open index.html and click “Preview card movement” repeatedly to cycle the keyboard-shortcuts task through Todo, Open, and Resolved. Existing Send to Codex, Mark resolved, Move to Open, and Undo actions also animate visible board cards.

Cards travel between lanes over 520ms with a slight lift. Surrounding cards settle over 380ms. Newly visible cards fade in. On mobile, where only one lane is visible, the destination card fades into the selected lane. Reduced-motion preferences disable movement. Light, dark, and System themes are inherited from the existing board demo.

This is an isolated copy of demos/task-board/index.html with mock data; production files are untouched. No drag-and-drop behavior is introduced.

Validation: embedded JavaScript passed a syntax check. Browser preview and screenshots were blocked because the browser tool disallows local file URLs; visual and interaction checks remain pending.
