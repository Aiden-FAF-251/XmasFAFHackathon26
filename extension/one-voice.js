// The popup's player and the PDF page are separate pages that can both speak. Whoever starts
// tells the others, so that two voices never overlap.
const channel = new BroadcastChannel('one-voice');

export const announceSpeaking = () => channel.postMessage('speaking');

/** @param {() => void} pause called when another page of this extension starts to speak */
export const onOtherPageSpeaking = (pause) => channel.addEventListener('message', pause);
