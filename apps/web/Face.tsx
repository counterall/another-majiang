import { tiles, type Tile } from "../../packages/engine/tiles.ts";
import { Lettering } from "./lettering.tsx";

const blue = "#101e70";
const red = "#a41716";
const green = "#065334";
const ivory = "#fff8e4";

type Mark = [x: number, y: number, ink: string, angle?: number];

const dots: Record<number, Mark[]> = {
  2: [[32, 26, green], [32, 60, blue]],
  3: [[21, 23, green], [32, 43, red], [43, 63, blue]],
  4: [[20, 26, blue], [44, 26, green], [20, 60, green], [44, 60, blue]],
  5: [[20, 26, blue], [44, 26, green], [32, 43, red], [20, 60, green], [44, 60, blue]],
  6: [[23, 18, green], [41, 18, green], [23, 50, red], [41, 50, red], [23, 68, red], [41, 68, red]],
  7: [[17, 17, green], [32, 26, green], [47, 35, green],
      [23, 51, red], [41, 51, red], [23, 69, red], [41, 69, red]],
  8: [16, 34, 52, 70].flatMap<Mark>(y => [[23, y, blue], [41, y, blue]]),
  9: [15, 32, 49].flatMap<Mark>(x => [[x, 19, green], [x, 43, red], [x, 67, blue]]),
};

function Circles({ n }: { n: number }) {
  if (n === 1) return <g transform="translate(32 43)" fill="none" strokeWidth="4.2">
    <circle r="21" stroke={blue}/>
    <circle r="15.6" stroke={green}/>
    <circle r="10.2" stroke={red}/>
  </g>;
  const radius = n === 2 ? 13.5 : n === 3 ? 10.6 : n <= 5 ? 8.9 : 8.1;
  return dots[n].map(([x, y, ink], i) =>
    <g key={i} transform={`translate(${x} ${y}) scale(${radius / 10})`}>
      <circle r="10" fill={ink}/>
      <g stroke={ivory} strokeWidth="1.15" fill="none">
        <circle r="6.8"/><circle r="3.7"/>
      </g>
      <circle r="1.15" fill={ivory}/>
    </g>);
}

function Sparrow() {
  return <g strokeLinejoin="round" strokeLinecap="round">
    <path fill={red} d="M25 25Q21 7 33 12T48 12Q44 20 32 15Q26 14 28 24L18 23Z"/>
    <path fill={blue} d="M24 21Q30 13 37 22L40 29Q46 18 51 21Q55 25 41 43Q37 49 25 44L21 33Q30 32 24 21Z"/>
    <path fill={ivory} d="M26 23Q32 17 36 24Q36 30 28 28ZM41 35L49 24L45 34Z"/>
    <circle cx="31" cy="24" r="2.2" fill={blue}/>
    <path d="M29 34L27 41M32 33L30 42M35 32L33 42M38 31L36 41" stroke={ivory} strokeWidth="1.1"/>
    <path fill={red} d="M25 43Q33 47 40 43Q33 53 38 77Q29 65 25 43Z"/>
    <path d="M30 48L35 68M34 48L35 58" stroke={ivory} fill="none"/>
    <path fill={green} d="M33 72Q20 57 17 36Q16 25 29 31Q21 41 33 72Z"/>
    <path d="M20 34L25 34M20 37L23 37M21 40Q23 51 28 61" stroke={ivory} fill="none"/>
    <path d="M10 55Q25 45 54 42" fill="none" stroke={green} strokeWidth="2"/>
    <path d="M18 46Q13 35 9 48ZM49 42Q55 31 57 42Z" stroke={blue} strokeWidth="2.5" fill="none"/>
    <path d="M31 47L35 43L39 47M38 46L42 41L46 45" fill="none" stroke={red} strokeWidth="2.4"/>
  </g>;
}

const bamboo: Record<number, Mark[]> = {
  2: [[32, 26, green], [32, 60, green]],
  3: [[32, 26, green], [17, 60, green], [47, 60, green]],
  4: [[20, 26, green], [44, 26, green], [20, 60, green], [44, 60, green]],
  5: [[17, 26, green], [47, 26, green], [32, 43, red], [17, 60, green], [47, 60, green]],
  6: [17, 32, 47].flatMap<Mark>(x => [[x, 26, green], [x, 60, green]]),
  7: [[32, 22, red], [17, 43, green], [32, 43, blue], [47, 43, green],
      [17, 64, green], [32, 64, blue], [47, 64, green]],
  8: [[17, 26, green], [24.5, 26, green, 35], [39.5, 26, green, -35], [47, 26, green],
      [17, 60, green], [24.5, 60, green, -35], [39.5, 60, green, 35], [47, 60, green]],
  9: [22, 43, 64].flatMap<Mark>(y => [[17, y, green], [32, y, red], [47, y, green]]),
};

function Sticks({ n }: { n: number }) {
  if (n === 1) return <Sparrow/>;
  const short = n === 7 || n === 9;
  return bamboo[n].map(([x, y, ink, angle = 0], i) =>
    <g key={i} transform={`translate(${x} ${y}) rotate(${angle}) scale(${short ? ".9 .67" : angle ? ".86 .94" : "1"})`}>
      <path fill={ink} d="M-3.6-5A5 5 0 1 1 3.6-5Q6 0 3.6 5A5 5 0 1 1-3.6 5Q-6 0-3.6-5Z"/>
      <path d="M-1-11V-6M-1-3V3M-1 6V11" stroke={ivory} strokeOpacity=".55" strokeWidth="1.3" strokeLinecap="round"/>
    </g>);
}

// hidden：按钮里的小牌面，由按钮的 aria-label 读出，牌面本身对读屏隐藏。
export function Face({ tile, className, hidden }: { tile: Tile; className?: string; hidden?: boolean }) {
  const i = tiles.indexOf(tile);
  const n = i % 9 + 1;
  return <span className={className ? `face ${className}` : "face"} {...hidden ? { "aria-hidden": true } : { title: tile, "aria-label": tile }}>
    <svg viewBox="0 0 64 86" aria-hidden="true">
      {i < 9 || i >= 27 ? <Lettering tile={tile} index={i}/> :
        i < 18 ? <Circles n={n}/> : <Sticks n={n}/>}
    </svg>
  </span>;
}
