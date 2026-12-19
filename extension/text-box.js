/**
 * Shows the model's text in a box over the web page.
 * This function runs inside the page, so it cannot use anything defined outside it.
 */
export const showTextBox = (text) => {
  let box = document.getElementById('spoken-page-reader-text');
  if (!box) {
    box = document.createElement('div');
    box.id = 'spoken-page-reader-text';
    const content = document.createElement('div');
    const closeButton = document.createElement('button');
    closeButton.textContent = 'Close';
    closeButton.addEventListener('click', () => box.remove());
    box.append(content, closeButton);
    document.body.append(box);
  }
  box.style.cssText = `position: fixed; right: 16px; bottom: 16px; z-index: 2147483647;
    box-sizing: border-box; width: 420px; max-width: 90vw; max-height: 60vh; overflow-y: auto;
    padding: 16px; border: 2px solid #143c8c; background: white; color: black;
    font: 18px/1.5 sans-serif; text-align: left;`;
  box.firstElementChild.textContent = text; // textContent, so the text can never run as HTML
};
