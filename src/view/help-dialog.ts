import { MOVEMENT_RECOVERY, REACTION_FRAMES, TURN_FRAMES } from '../battle/index.ts';
import { createElement } from './dom.ts';

const RULES: readonly string[] = [
  '行動ボタンを押すと、自分のタイムラインに予定が並びます。いくつ並べても構いません。「実行」で時間が進みます。',
  `待つ・前進・後退の長さは自由です。帯を横に引っ張るか、−と＋で変えます。終わりには必ず${MOVEMENT_RECOVERY}Fの隙ができます。`,
  '予定が尽きたとき、相手の技が見えたとき、斬り合いが起きたときは、次に動けるようになった所で止まり、残りの予定を組み直せます。',
  '予定は相手には見えません。',
  `予定を組んでいる間は、相手が始めてから${REACTION_FRAMES}Fたっていない動きが「？」になります。もう終わったかどうかも分かりません。攻撃が当たると、その時点までの動きがすべて見えます。`,
  '「実行」を押すと、「？」の間に相手が動き出した所まで戻って、お互いの動きを同時に流します。',
  '技ごとに決まった全体のフレームが終わると動けます。頭の上に、出している技と、動けるまでの残りが出ます。',
  '前進・後退・前転・後転を予定に入れると、着く場所に薄い自分が立ちます。相手が動かなかった場合の場所です。相手がまだ動ける間の前転は、距離が変わりうるので点線と「約」で出します。',
  '攻撃ボタンの「確定！」は、予定の最後に足せば必ず当たる印です。「潰されるかも」は、当たる前に相手の攻撃をもらうかもしれない印です。',
  `背後に回られると、次の行動を選ぶ前に、振り向くのに${TURN_FRAMES}Fかかります。`,
  '大攻撃の隙が大きいのは、空振りしたときです。当たると、相手は自分より長くのけぞります。',
  'タイムラインの赤い線は、相手が動かなければ攻撃が当たる時刻です。',
  '前進は相手に近づく向き、後退は離れる向きです。ガードはありません。',
];

const MATCHUPS: readonly (readonly [string, string])[] = [
  ['小攻撃', '出が速く、近くの大攻撃や待ちに勝つ。見えた前転の隙にも間に合う'],
  ['大攻撃', 'とても長く届き、痛い。その場回避の隙にも当たる。空振りすると大攻撃で返される'],
  ['その場回避', '攻撃をかわす。小攻撃をかわすと、小攻撃で反撃できる'],
  ['前転', '相手の背後まで転がり、振り向かせる。大攻撃をすり抜けると、大攻撃で反撃できる。近くで待って見られると、小攻撃で狩られる'],
  ['後転', '大きく離れる。壁際では離れられない'],
  ['後退', '間合いの先端で攻撃を空振りさせて、大攻撃で反撃できる'],
];

export function createHelpDialog(): HTMLDialogElement {
  const dialog: HTMLDialogElement = createElement('dialog', 'help');
  const rules: HTMLElement = createElement('ul', 'help__rules');
  rules.append(...RULES.map((rule: string): HTMLElement => createElement('li', '', rule)));
  const matchups: HTMLElement = createElement('dl', 'help__matchups');
  for (const [name, description] of MATCHUPS) {
    matchups.append(createElement('dt', '', name), createElement('dd', '', description));
  }
  const close: HTMLButtonElement = createElement('button', 'tools__button', '閉じる');
  close.addEventListener('click', (): void => dialog.close());
  dialog.append(createElement('h2', '', '遊び方'), rules, createElement('h2', '', '技の役割'), matchups, close);
  return dialog;
}
