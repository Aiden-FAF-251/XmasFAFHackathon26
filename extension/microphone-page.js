import { AnswerPlayer } from './answer-player.js';
import { prepareText, speakText } from './backend-client.js';
import { closeMicrophone, openMicrophone } from './microphone.js';
import { announceSpeaking } from './one-voice.js';
import { byId, errorText, showStatus } from './player-view.js';

const voice = new AnswerPlayer({
  prepare: prepareText,
  speak: speakText,
  onSilent: (error) => console.warn('Message not spoken:', error),
});

const say = (text) => {
  announceSpeaking();
  voice.say(text.replace(/\s+/g, ' ').trim(), { filterBadWords: false, speed: 1 });
};

const tell = (message) => {
  showStatus(message);
  say(message);
};

byId('btn-allow').addEventListener('click', async () => {
  voice.pause();
  try {
    closeMicrophone(await openMicrophone()); // only the permission is needed here
    tell('Gata. Închide această filă și apasă din nou Întreabă cu vocea.');
  } catch (error) {
    console.warn('Microphone not allowed:', error);
    tell(errorText(error.code));
  }
});

// A listener who cannot see would not know why a new page has opened.
say(byId('explanation').textContent);
