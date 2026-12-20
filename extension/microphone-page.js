import { closeMicrophone, openMicrophone } from './microphone.js';
import { errorText, showStatus } from './player-view.js';

document.getElementById('btn-allow').addEventListener('click', async () => {
  try {
    closeMicrophone(await openMicrophone()); // only the permission is needed here
    showStatus('Gata. Închide această filă și apasă din nou Întreabă cu vocea.');
  } catch (error) {
    console.warn('Microphone not allowed:', error);
    showStatus(errorText(error.code));
  }
});
