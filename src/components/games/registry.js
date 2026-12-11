// src/components/games/registry.js
// Single source of truth for playable games. To add a game: build its component,
// then add one entry here. Lobby/Home/Room all read from this list.
import MahjongGame from "../MahjongGame";
import MemoryGame from "../MemoryGame";
import SpeedMath from "./SpeedMath";
import TapRush from "./TapRush";
import WordRush from "./WordRush";
import ArrowEscape from "./ArrowEscape";
import DinoDash from "./DinoDash";
import NumberRush from "./NumberRush";
import ColorDash from "./ColorDash";
import Pipes from "./Pipes";
import FlappyDash from "./FlappyDash";
import SlidePuzzle from "./SlidePuzzle";
import BlockDrop from "./BlockDrop";
import RoadHopper from "./RoadHopper";
import RailRunner from "./RailRunner";
import Speedway from "./Speedway";
import DodgeStorm from "./DodgeStorm";
import MazeRunner from "./MazeRunner";
import TypingRace from "./TypingRace";
import PianoTiles from "./PianoTiles";
import KitchenRush from "./KitchenRush";
import MovingDay from "./MovingDay";
import SunshardTower from "./SunshardTower";
import Emberfall from "./Emberfall";
import HollowGame from "./HollowGame";
import ShadowSneak from "./ShadowSneak";
import SumPop from "./SumPop";
import CopyCat from "./CopyCat";

// `col` is the game's colour across the whole product — Home tile header,
// Lobby picker, open-room card, peeking buddy. One game, one colour, everywhere.
//
// Optional:
//   coopMax          the game can be played together, on one side, by up
//                    to this many (the lobby offers it; rooms.mode 'coop')
//   defaultDuration  the clock the lobby picks when you choose this game
//   endless          no clock at all: always unlimited, and the lobby and the
//                    waiting room don't offer a match length
//   ownsSpectating   the game draws its own "who to watch" picker, so the
//                    room's is not laid over the top of it
//   coopDefault      "Play as a team" starts ticked for this game (the games
//                    made for it); otherwise the lobby starts it unticked
//   coopLabel        what playing as a team means in this game (a short line)
//   coopNote         what the waiting room says to a team room
const ALL = [
  {
    slug: "mahjong", name: "Mahjong Solitaire", icon: "🀄",
    blurb: "Match free tiles and clear the board before the clock stops.",
    minPlayers: 1, maxPlayers: 8, tag: "Classic", col: "var(--sun)",
    coopMax: 4,
    coopLabel: "one stack — take pairs together",
    coopNote: "One stack for all of you. Pick a tile, and anyone can take it with its twin. Clear the stack together to win.",
    Component: MahjongGame,
  },
  {
    slug: "memory", name: "Memory Match", icon: "🃏",
    blurb: "Flip cards, remember pairs, race everyone else to the last one.",
    minPlayers: 1, maxPlayers: 8, tag: "Classic", col: "var(--coral)",
    coopMax: 4,
    coopLabel: "one deck — find the pairs together",
    coopNote: "One deck for all of you. Each of you turns one card at a time — turn the twin of anyone's card to make a pair. Clear the deck together to win.",
    Component: MemoryGame,
  },
  {
    slug: "speedmath", name: "Speed Math", icon: "➗",
    blurb: "Answer fast, build a streak, watch the bonus points stack up.",
    minPlayers: 1, maxPlayers: 8, tag: "Brain", col: "var(--mint)",
    Component: SpeedMath,
  },
  {
    slug: "sumpop", name: "Sum Pop", icon: "➕",
    blurb: "Tap the numbers that add up to the target and they pop. Go over and you bust. Bigger grids, bigger sums.",
    minPlayers: 1, maxPlayers: 8, tag: "Brain", col: "var(--mint)",
    Component: SumPop,
  },
  {
    slug: "reaction", name: "Tap Rush", icon: "⚡",
    blurb: "Smash the lit tiles. Touch a bomb and you lose the streak.",
    minPlayers: 1, maxPlayers: 8, tag: "Reflex", col: "var(--sky)",
    Component: TapRush,
  },
  {
    slug: "wordrush", name: "Word Rush", icon: "🔤",
    blurb: "Unscramble as many words as you can before time runs out.",
    minPlayers: 1, maxPlayers: 8, tag: "Word", col: "var(--lime)",
    coopMax: 4,
    coopLabel: "one pile of words — solve them together",
    coopNote: "One pile of words for all of you — each of you works on your own word. Solve enough together to reach the goal.",
    Component: WordRush,
  },
  {
    slug: "arrows", name: "Arrow Escape", icon: "🏹",
    blurb: "Tap an arrow to slide it off the board, but only if its path is clear.",
    minPlayers: 1, maxPlayers: 8, tag: "Puzzle", col: "var(--bubble)",
    Component: ArrowEscape,
  },
  {
    slug: "dino", name: "Dino Dash", icon: "🦖",
    blurb: "Jump the cacti, duck the birds. Crash and you're back to slow, so keep running.",
    minPlayers: 1, maxPlayers: 8, tag: "Reflex", col: "var(--leaf)",
    Component: DinoDash,
  },
  {
    slug: "numbers", name: "Number Rush", icon: "🔢",
    blurb: "Tap 1, 2, 3… in order. Every grid you clear brings a bigger, busier one.",
    minPlayers: 1, maxPlayers: 8, tag: "Focus", col: "var(--ice)",
    Component: NumberRush,
  },
  {
    slug: "colors", name: "Color Dash", icon: "🎨",
    blurb: "Find the colour on the card before the bar runs out. Streaks score big.",
    minPlayers: 1, maxPlayers: 8, tag: "Reflex", col: "var(--berry)",
    Component: ColorDash,
  },
  {
    slug: "copycat", name: "Copy Cat", icon: "🐱",
    blurb: "A pattern of coloured squares is shown: tap your grid until yours looks the same. Faster is better.",
    minPlayers: 1, maxPlayers: 8, tag: "Focus", col: "var(--peach)",
    Component: CopyCat,
  },
  {
    slug: "pipes", name: "Pipes", icon: "🚰",
    blurb: "Turn the pipes until every one joins up to the source. No loose ends!",
    minPlayers: 1, maxPlayers: 8, tag: "Puzzle", col: "var(--pipe)",
    coopMax: 4,
    coopLabel: "one garden — join the pipes together",
    coopNote: "One board for all of you: a pipe anyone turns, turns on everyone's phone. Water 3 gardens together to win.",
    Component: Pipes,
  },
  {
    slug: "flappy", name: "Flappy Dash", icon: "🐤",
    blurb: "Tap to flap. Squeeze through the pipes and try not to meet one.",
    minPlayers: 1, maxPlayers: 8, tag: "Reflex", col: "var(--chick)",
    Component: FlappyDash,
  },
  {
    slug: "slide", name: "Slide Puzzle", icon: "🔀",
    blurb: "Slide the tiles until 1–8 are back in order. Fewer moves, more points.",
    minPlayers: 1, maxPlayers: 8, tag: "Puzzle", col: "var(--slate)",
    Component: SlidePuzzle,
  },
  {
    slug: "blocks", name: "Block Blast", icon: "🧱",
    blurb: "Fit the pieces in and clear whole rows and columns.",
    minPlayers: 1, maxPlayers: 8, tag: "Classic", col: "var(--brick)",
    Component: BlockDrop,
  },
  {
    // the "racer" slot: Turbo Racer once, now Road Hopper (the slug stays, so
    // old rooms and results still line up)
    slug: "racer", name: "Road Hopper", icon: "🐔",
    blurb: "Hop across roads, rivers and railways — how far can you get?",
    minPlayers: 1, maxPlayers: 8, tag: "Arcade", col: "var(--slate)",
    Component: RoadHopper,
  },
  {
    slug: "runner", name: "Rail Runner", icon: "🏃",
    blurb: "Run the rails: jump the barriers, slide under the bars, dodge the trains.",
    minPlayers: 1, maxPlayers: 8, tag: "Arcade", col: "var(--coral)",
    Component: RailRunner,
  },
  {
    slug: "speedway", name: "Speedway", icon: "🏁",
    blurb: "Top-down drift racing. Slide the corners to charge a boost — first across the line wins.",
    minPlayers: 1, maxPlayers: 8, tag: "Arcade", col: "var(--sky)",
    Component: Speedway,
  },
  {
    slug: "storm", name: "Dodge Storm", icon: "⚡",
    blurb: "Stay alive while the shards close in from every side.",
    minPlayers: 1, maxPlayers: 8, tag: "Arcade", col: "var(--berry)",
    Component: DodgeStorm,
  },
  {
    slug: "maze", name: "Maze Runner", icon: "🧭",
    blurb: "One way out, and it gets bigger every time you find it.",
    minPlayers: 1, maxPlayers: 8, tag: "Brain", col: "var(--leaf)",
    defaultDuration: 300,
    Component: MazeRunner,
  },
  {
    slug: "typing", name: "Typing Race", icon: "⌨️",
    blurb: "Type the words as fast as you can. Same words for everyone, streaks score big.",
    minPlayers: 1, maxPlayers: 8, tag: "Speed", col: "var(--ice)",
    Component: TypingRace,
  },
  {
    slug: "piano", name: "Piano Tiles", icon: "🎹",
    blurb: "Tap the black tiles, never the white. Every tile is the next note of the song.",
    minPlayers: 1, maxPlayers: 8, tag: "Speed", col: "var(--bubble)",
    Component: PianoTiles,
  },
  {
    slug: "kitchen", name: "Kitchen Rush", icon: "🍳",
    blurb: "Chop, cook, plate up and serve before the orders run out. Best with friends in one kitchen.",
    minPlayers: 1, maxPlayers: 8, tag: "Together", col: "var(--peach)",
    coopMax: 4, coopDefault: true, defaultDuration: 300, ownsSpectating: true,
    coopLabel: "one kitchen, every cook in it",
    coopNote: "One kitchen for all of you: split the work — chop, cook, plate up and serve.",
    Component: KitchenRush,
  },
  {
    slug: "moving", name: "Moving Day", icon: "📦",
    blurb: "Empty the house into the van before the clock runs out: boxes, lamps, the telly — and a sofa that needs two. Watch out for Biscuit.",
    minPlayers: 1, maxPlayers: 8, tag: "Together", col: "var(--sun)",
    coopMax: 4, coopDefault: true, ownsSpectating: true,
    coopLabel: "one house — the big things need two of you",
    coopNote: "One house for all of you: grab an end of the sofa each, throw the boxes out of the window, and mind the dog.",
    Component: MovingDay,
  },
  {
    slug: "sunshard", name: "Sunshard Jump", icon: "🏝️",
    blurb: "A 3D climb up a giant Sky Tree: jump, double-jump and glide up the spiral of floating stones to the Sun Crown before the rising storm catches you.",
    minPlayers: 1, maxPlayers: 8, tag: "Adventure", col: "var(--sky)",
    coopMax: 4, coopDefault: true, defaultDuration: 0, endless: true,
    coopLabel: "tied together — one of you on the Crown is the Crown for all",
    coopNote: "You're chained together up the tree — you can't get too far apart. Caught by the Gloom, a friend hauls you back up. One of you on the Sun Crown, and you all go on to the next tree.",
    Component: SunshardTower,
  },
  {
    slug: "emberfall", name: "Emberfall", icon: "🔥",
    blurb: "A 3D island adventure, alone or with a friend: pick a hero, beat three guardians for their Ember Shards, then the Cinder Colossus.",
    minPlayers: 1, maxPlayers: 2, tag: "Adventure", col: "var(--coral)",
    coopMax: 2, coopDefault: true, defaultDuration: 0, endless: true,
    coopLabel: "one island — the same guardians, one quest",
    coopNote: "You're on the same island: you see each other, your blows land on the same guardians, and a shard either of you wins is both of yours. Untick it and you each get your own island and race for points.",
    Component: Emberfall,
  },
  {
    slug: "hollow", name: "Hollow Hours", icon: "🕰️",
    blurb: "A side-on horror adventure: a tiny child in a house built for giants. Sneak past the Keeper, hide from the Cuckoo, climb the Bell Tower by midnight.",
    minPlayers: 1, maxPlayers: 2, tag: "Horror", col: "var(--grape)",
    coopMax: 2, coopDefault: true, defaultDuration: 0, endless: true,
    coopLabel: "one chapter — through every room together",
    coopNote: "You go on to each room only when both of you are through. Crouch to give your friend a boost; at the top of the tower, pull the two levers together. If it catches either of you, you both start that room again.",
    Component: HollowGame,
  },
  {
    slug: "sneak", name: "Shadow Sneak", icon: "🔦",
    blurb: "A lighthouse sweeps its beam over the dark, and walls cast real shadows. Sneak from shadow to shadow, reach the lighthouse and switch it off.",
    minPlayers: 1, maxPlayers: 8, tag: "Stealth", col: "var(--slate)",
    coopMax: 4,
    coopLabel: "one lighthouse — it goes out when you're all at its door",
    coopNote: "You all sneak the same ground. Stand on a 🔔 bell and the lamp stares at you while your friends run. It only goes out when everyone is at the door — and anyone spotted makes it turn faster.",
    Component: ShadowSneak,
  },
  {
    // Not a game: a room to watch a movie in (src/pages/MovieRoom.jsx), made
    // from the Rooms page. `room: true` keeps it off the Play and Home lists;
    // it is here so a room of it has a name, an icon and a colour.
    // It is never started; the room's call plays the film (config/calls.js).
    slug: "movie", name: "Movie Night", icon: "🎬",
    blurb: "Watch a movie together: pick one from your phone and everyone in the room sees and hears it, Dolby sound and subtitles included. Talk over it like you're on the same sofa.",
    minPlayers: 2, maxPlayers: 4, tag: "Watch", col: "var(--coral)",
    defaultDuration: 0, endless: true, room: true,
    Component: () => null,
  },
];

// the games you can pick to play (a movie room isn't one)
export const GAMES = ALL.filter((g) => !g.room);
export const GAME_MAP = Object.fromEntries(ALL.map((g) => [g.slug, g]));

export function getGame(slug) {
  return GAME_MAP[slug] || null;
}

// The 3D games are each a piece of code fetched when first opened. Asked for
// early — as a friend's Watch is tapped, as a room's page learns its game —
// that piece is here by the time the game is drawn, instead of being fetched
// after everything else. (The same import as the game's own, so one fetch.)
const PIECES = {
  dino: () => import("./DinoDashInner"), storm: () => import("./DodgeStormInner"), flappy: () => import("./FlappyDashInner"),
  hollow: () => import("./HollowGameInner"), kitchen: () => import("./KitchenRushInner"), maze: () => import("./MazeRunnerInner"),
  moving: () => import("./MovingDayInner"), racer: () => import("./RoadHopperInner"), sneak: () => import("./ShadowSneakInner"),
};
export function preloadGame(slug) {
  const f = PIECES[slug];
  if (f) { try { f().catch(() => {}); } catch { /* it loads when the game opens */ } }
}

export function getGameComponent(slug) {
  return (GAME_MAP[slug] || GAME_MAP.mahjong).Component;
}
