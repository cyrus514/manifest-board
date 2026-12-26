// The words for what the board remembers: "remember that my sister is called Ada", "what do you know about me", "forget that". Pure, no DOM.
import { Problem } from './words.js';

const view = (args, say) => ({ kind: 'view', action: 'memory', args, say });
const KEEP = /^(?:(?:please|can you|could you|i want you to|you should) )*(?:remember|keep in mind|bear in mind|memori[sz]e|don'?t (?:ever )?forget|never forget|note for (?:yourself|later|next time))(?: for (?:next time|later|the future|good))?(?:,|:)? (?<that>(?:that|the fact that) )?(?<what>.+)$/i;
/** Without "that" it has to say something, or it may be a thing to do: "remember to call Ada", "remember the milk". */
const SAYS = /^(?:i|i'm|i've|we|we're|he|she|they|it|my|our|his|her|their|the|this|these|[\p{L}'-]+)\b.*?(?:\b(?:is|are|am|was|were|has|have|had|like|likes|love|loves|hate|hates|prefer|prefers|want|wants|need|needs|use|uses|live|lives|work|works|means?|starts?|ends?|costs?|goes|go|always|never|usually|don'?t|doesn'?t|can'?t|resets?|called|named)\b|'(?:s|m|re|ve)\b)/iu;
const VIEW = /\b(?:view|scene|board|screen|spot|place)$/i;
const FROM_NOW = /^(?:from now on|from here on|in (?:the )?future|going forward|as a rule)(?:,)? (?<what>.{6,})$/i;
const SHOW = /^(?:(?:show|open|see|list|tell|read|give)(?: me)? )?(?:(?:the|your|my|all(?: of)?(?: the| your| my)?) )?(?:memory|memories)(?: (?:list|panel|settings?))?$|^(?:what|which things|tell me what|show me what|list what|everything)(?: all)? (?:do |did |have |can )?you (?:still )?(?:remember(?:ed)?|know|got)(?: (?:about|of|on|from) (?<about>.+?))?(?: so far| now)?$|^do you (?:remember|know) (?:anything|something|things)(?: about (?<about2>.+))?$/i;
const ALL = /^(?:forget|delete|clear|erase|wipe|remove|empty|reset) (?:(?:everything|all|anything)(?: (?:that )?you(?:'ve| have)? (?:know|remember(?:ed)?|learn(?:ed|t))(?: about me)?| about me| (?:from|in|of) (?:your|the|my) memory)|(?:all (?:of )?)?(?:your|the|my) (?:whole )?memor(?:y|ies))$/i;
const FORGET = /^(?:please )?(?:forget|stop remembering|don'?t remember|un-?remember|remove from (?:your )?memory)(?: about| (?:the fact )?that)? (?<what>(?!(?:it|that|this|about it|about that)$).+?)(?: any ?more)?$/i;
const OFF = /^(?:turn|switch) (?:off (?:the |your |my )?memory|(?:the |your |my )?memory off)$|^(?:stop|quit) remembering(?: (?:things|anything|everything|me|what i (?:say|ask)))?$|^don'?t remember (?:anything|things|what i (?:say|ask))$/i;
const ON = /^(?:turn|switch) (?:on (?:the |your |my )?memory|(?:the |your |my )?memory (?:back )?on)$|^(?:start|begin) remembering(?: (?:things|again|what i (?:say|ask)))?(?: again)?$/i;
/** A new thread, and looking at the one of now. */
const FRESH = /^(?:(?:let'?s |can we |i want to )?(?:start|begin|open|have|make|do)(?: over)?(?: with)?(?: me)? )?(?:an? )?(?:whole |completely |brand )?(?:new|fresh|another|different|blank) (?:conversation|chat|talk|thread|topic|subject)$|^(?:clear|reset|end|close|finish|forget|delete|leave) (?:the|this|our|my) (?:whole )?(?:conversation|chat|thread)$|^change (?:the )?(?:topic|subject)$|^(?:let'?s |can we )?talk about something (?:else|different|new)$/i;
const THREAD = /^(?:(?:show|open|see|read|give|bring up)(?: me)? )?(?:(?:the|our|my|this|your) )?(?:(?:whole |full |entire |last )?conversation(?: (?:history|log|panel|so far))?|chat (?:history|log|panel)|chats?|history of (?:our|the|this) (?:conversation|chat)|what we(?:'ve| have)? (?:said|talked about)(?: so far)?)$/i;
const ME = /^(?:me|myself|us|all this|this)$/i;
/** "My sister is called Ada" as Claude will read it, a month from now. The words stay theirs. */
export const factOf = (text) => { const words = text.replace(/[\s.!]+$/, '').trim(); return words && words[0].toUpperCase() + words.slice(1); };

function keeping(said) {
  const cmd = said.replace(/[\s.!?]+$/, '');
  if (ON.test(cmd)) return view({ do: 'on' }, 'The board remembers again'); if (OFF.test(cmd)) return view({ do: 'off' }, 'The board remembers nothing new now. What it knew is kept until you say “forget everything you know”');
  if (ALL.test(cmd)) return view({ do: 'clear' }, 'Forgot everything');
  if (FRESH.test(cmd)) return view({ do: 'fresh' }, 'This is a new conversation'); if (THREAD.test(cmd) && !/^(?:my|your|chats?$)/i.test(cmd)) return view({ do: 'talk' }, 'Here is our conversation');
  let m = cmd.match(SHOW); if (m) { const about = m.groups.about || m.groups.about2; return view({ do: 'show', ...(about && !ME.test(about) && { about }) }, 'Here is what the board remembers'); }
  m = cmd.match(FROM_NOW); if (m) return view({ do: 'add', text: factOf(`From now on: ${m.groups.what}`) }, 'The board will remember that');
  m = cmd.match(KEEP); if (m && !VIEW.test(m.groups.what) && (m.groups.that || (SAYS.test(m.groups.what) && !/^to\b/i.test(m.groups.what)))) return view({ do: 'add', text: factOf(m.groups.what) }, 'The board will remember that');
  m = cmd.match(FORGET); if (m && /^(?:forget|don't|dont|stop|un|please|remove)/i.test(cmd)) { if (/^(?:everything|all)$/i.test(m.groups.what)) throw new Problem('Say “forget everything you know” to empty the memory, or “clear everything” to empty the board. Nothing was changed.', 'info'); return view({ do: 'forget', about: m.groups.what }, 'Forgot that'); }
  return null;
}
export const remembering = [keeping];
