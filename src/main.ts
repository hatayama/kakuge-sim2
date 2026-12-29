import './style.css';
import { mountGame } from './view/index.ts';

const root: HTMLElement | null = document.querySelector<HTMLElement>('#app');
if (root === null) {
  throw new Error('#app is missing in index.html');
}
mountGame(root);
