import banks from './slang-library.js'
import { sentences, variations } from './slang-sentences.js'
import { maxPhrases } from './slang-max.js'
import type { Style } from '../lib/slang.js'

export const styles: Style[] = [
  {
    name: 'Ghetto', starts: ['Yo', 'Ayo', 'Ayo fam', 'Ayo dawg'],
    levels: [
      { 'how are you': "how you doin'", 'what are you doing': 'what you up to', 'hello': 'hey', 'friend': 'buddy', 'going to': 'gonna', 'want to': 'wanna', 'let me': 'lemme', 'give me': 'gimme', 'got to': 'gotta', 'have to': 'gotta', 'okay': 'aight', 'yes': 'yeah', 'no': 'nah', 'because': 'cuz', 'you all': "y'all" },
      { 'hey': 'yo', 'hello': 'yo', 'friends': 'the crew', 'my friends': 'my crew', 'my friend': 'my boy', 'friend': 'homie', 'come over': 'come through', 'come here': 'pull up', 'call me': 'hit me up', 'text me': 'hit me up', 'let me know': 'lmk', 'really': 'for real', 'very': 'mad', 'money': 'bread', 'car': 'ride', 'house': 'crib', 'food': 'grub', 'good': 'solid', 'cool': 'dope', 'amazing': 'fire', 'leave': 'bounce', 'go home': 'head back to the crib', 'pick you up': 'come scoop you', 'pick me up': 'scoop me', 'hang out': 'kick it', 'see you later': 'catch you later', 'brother': 'bro' },
      { 'what are you doing': 'whatchu doin\'', 'what do you mean': 'whatchu mean', 'where are you': 'where you at', 'are you coming': 'you pullin\' up', 'are you going to': 'you gonna', 'do you want to': 'you tryna', 'i want to': "I'm tryna", 'i am going to the': "I'm headed to da", "i'm going to the": "I'm headed to da", 'i am going to': "I'm finna" , "i'm going to": "I'm finna", "i'm about to": "I'm finna", "i'm on my way": "I'm on the way", "i don't know": 'I dunno', 'i do not know': 'I dunno', "isn't": "ain't", "aren't": "ain't", 'that is': "that's", 'everyone': 'everybody', 'okay': 'bet', 'sounds good': 'bet', 'of course': 'for sure', 'thanks': 'good lookin\' out', 'thank you': 'good lookin\' out', 'sorry': 'my bad', 'ridiculous': 'wild', 'funny': 'funny as hell', 'crazy': 'wild', 'lying': "cappin'", 'stop lying': 'quit cappin\'', 'seriously': 'deadass', 'honestly': 'real talk', 'a lot of': 'hella', 'party': 'kickback', 'talk to': 'holla at' },
      { 'my friends': 'my day ones', 'my friend': 'my dawg', 'friend': 'dawg', 'bro': 'bruh', 'man': 'dawg', 'right now': 'rn', 'for real': 'fr', 'really': 'deadass', 'very': 'hella', 'with': 'wit', 'them': 'em', 'your': 'yo', 'you': 'ya', 'this': 'dis', 'that': 'dat', 'the': 'da', 'and': 'n', 'to be honest': 'real talk', 'to be real with you': 'keepin’ it a buck wit you', 'i am': "I'm", 'i will': "I'ma", "i'll": "I'ma", "it's not": "it ain't", 'it is not': "it ain't", 'what is up': 'wassup', "what's up": 'wassup', 'are you serious': 'you fr', 'what are you doing': 'wyd', 'on my way': 'otw', 'come over': 'slide through', 'hurry up': 'quit playin’ and move', 'i understand': 'say less', 'no problem': 'you good', 'absolutely': 'hell yeah' },
    ],
  },
  {
    name: 'African', starts: ['Hey', 'My friend', 'Ah, my friend', 'Ah, my dear friend'],
    levels: [
      { 'hello': 'how far', 'how are you': 'how are you doing', 'hey': 'ah', 'hey friend': 'ah, my friend', 'hello friend': 'hello, my friend', 'please': 'kindly', 'okay': 'alright', 'yes': 'yes now', 'really': 'truly', 'very': 'quite', 'soon': 'in a bit', 'thanks': 'thank you' },
      { 'what are you doing': 'what are you up to', 'what happened': 'what is the matter', 'come here': 'come this way', 'wait': 'hold on a moment', 'right now': 'right away', 'a little': 'small small', 'friend': 'my dear', 'my friend': 'my dear friend', 'bro': 'my brother', "don't worry": 'no worries at all', 'no problem': 'no trouble', 'i am going to': 'I am going to', "i'm going to": 'I am going to', 'you guys': 'you people' },
      { 'how are you': 'how is everything with you', 'where are you': 'where are you now', 'hurry up': 'be quick now', 'are you serious': 'are you being serious at all', 'i do not know': 'I cannot say', "i don't know": 'I cannot say', 'stop': 'please stop', 'thank you': 'many thanks', 'really': 'actually', 'very': 'very very', 'good': 'fine', 'crazy': 'too much' },
      { 'what are you doing': 'what is it you are doing', 'please': 'I beg you', 'listen': 'hear me well', 'today': 'this very day', 'right now': 'now now', 'later': 'later on', 'come over': 'come and see me', 'why': 'how come', 'of course': 'most certainly' },
    ],
  },
  {
    name: 'Fruity', starts: ['Babe', 'Honey', 'Oh honey', 'Girl, listen'],
    levels: [
      { 'hello': 'hey love', 'hey': 'hey babe', 'hey friend': 'hey bestie', 'hello friend': 'hey bestie', 'friend': 'bestie', 'yes': 'absolutely', 'no': 'nope', 'very': 'so', 'good': 'lovely', 'beautiful': 'gorgeous', 'cool': 'cute', 'thanks': 'thanks love' },
      { 'what are you doing': 'what are we doing', 'how are you': 'how are we feeling', 'i love': 'I adore', 'amazing': 'fabulous', 'great': 'divine', 'really': 'literally', 'tell me': 'spill', 'gossip': 'tea', 'outfit': 'look', 'guys': 'babes', 'okay': 'alright darling' },
      { 'what happened': 'what’s the tea', 'i like': 'I’m living for', 'i love': 'I’m obsessed with', 'bad': 'tragic', 'crazy': 'unhinged', 'funny': 'hilarious', 'yes': 'yesss', 'no way': 'shut up', 'are you serious': 'are you for real, babe', 'please': 'pretty please', 'so much': 'to pieces' },
      { 'hello': 'heyyy gorgeous', 'hey': 'heyyy queen', 'what are you doing': 'what are we getting into', 'look at': 'get into', 'perfect': 'flawless', 'very': 'ridiculously', 'good': 'iconic', 'bye': 'kisses', 'absolutely': 'one hundred percent, darling' },
    ],
  },
  {
    name: 'Stupid', starts: ['Uh', 'Um, like', 'Wait, uh', 'Hold up, I’m lost'],
    levels: [
      { 'hello': 'uh hey', 'hey': 'uh hi', 'yes': 'I think so', 'no': 'I guess not', 'okay': 'okay I guess', 'because': 'cuz', 'really': 'like, really', 'very': 'like, super' },
      { 'what are you doing': 'what’re you, like, doing', 'where': 'where exactly', 'why': 'how come', 'thing': 'thingy', 'stuff': 'stuff and things', 'i know': 'I think I know', 'i think': 'I guess', 'forgot': 'totally forgot', 'i understand': 'I think I get it', 'maybe': 'maybe or whatever' },
      { 'how are you': 'how’s that whole you thing going', 'what happened': 'wait, what just happened', "i don't know": 'I got no clue', 'right now': 'like, now-ish', 'tomorrow': 'the day after today', 'yesterday': 'the day before today', 'name': 'what’s-it-called', 'friend': 'buddy' },
      { 'what are you doing': 'wait, what was the thing you were doing', 'the': 'the, uh,', 'and': 'and like', 'this': 'this here', 'that': 'that there', 'good': 'good-ish', 'okay': 'uhh sure, I guess' },
    ],
  },
  { name: 'Chinese', starts: [], levels: [{ eggroll: 'egg woll', eggrolls: 'egg wolls', roll: 'woll', rolls: 'wolls' }, {}, {}, {}] },
  {
    name: 'Amish', starts: ['Friend', 'Dear friend', 'Good friend', 'Now then, dear friend'],
    levels: [
      { hello: 'greetings', hey: 'good day', yes: 'indeed', no: 'nay', please: 'kindly', okay: 'very well', thanks: 'much obliged', very: 'quite', really: 'truly', friends: 'neighbors' },
      { 'how are you': 'how do you fare', 'what are you doing': 'what are you about', 'come over': 'come by for a visit', 'let me know': 'send word', 'text me': 'send me word', 'call me': 'give me word', car: 'buggy', home: 'homestead', house: 'farmhouse', dinner: 'supper', clothes: 'garments', good: 'fine' },
      { "i'm": 'I am', "i'll": 'I shall', "don't": 'do not', "can't": 'cannot', 'i will': 'I shall', 'right now': 'at once', soon: 'before long', hurry: 'make haste', 'a lot': 'a great deal', 'see you later': 'until we meet again', party: 'gathering' },
      { 'what are you doing': 'what art thou doing', 'where are you': 'where art thou', 'how are you': 'how dost thou fare', 'you are': 'thou art', 'are you': 'art thou', 'do you': 'dost thou', 'your': 'thy', 'yours': 'thine', 'my friend': 'my good neighbor', 'today': 'this day', 'tonight': 'this evening' },
    ],
  },
  {
    name: 'Gen Z', starts: ['Hey', 'Lowkey', 'Ngl', 'Bestie, ngl'],
    levels: [
      { hello: 'hey', friend: 'bestie', friends: 'besties', yes: 'yeah', no: 'nah', okay: 'bet', good: 'solid', cool: 'fire', 'going to': 'gonna', 'want to': 'wanna', really: 'legit', 'by the way': 'btw' },
      { 'what are you doing': 'wyd', 'how are you': 'hru', 'i don’t know': 'idk', 'i do not know': 'idk', 'right now': 'rn', 'let me know': 'lmk', 'to be honest': 'tbh', 'for real': 'fr', 'i love': 'I’m obsessed with', amazing: 'iconic', funny: 'hilarious', 'hang out': 'link up', outfit: 'fit', suspicious: 'sus' },
      { 'no way': 'ain’t no way', 'are you serious': 'are you fr', 'i am tired': 'I’m cooked', "i'm tired": 'I’m cooked', 'that’s funny': 'I’m dead', 'that is funny': 'I’m dead', lying: 'capping', 'not lying': 'no cap', 'tell me': 'spill', awkward: 'cringe', boring: 'mid', crazy: 'wild', 'very': 'super', 'seriously': 'deadass' },
      { hello: 'heyyy bestie', hey: 'heyyy', 'really': 'highkey', 'for real': 'fr fr', 'that is good': 'that slaps', 'that’s good': 'that slaps', 'i agree': 'facts', 'i understand': 'say less', 'i am in trouble': 'I’m cooked', embarrassing: 'cringe', 'good': 'goated', 'everyone': 'chat' },
    ],
  },
  {
    name: 'Southern', starts: ['Well', 'Hey now', 'Well shoot', 'Well now, darlin’'],
    levels: [
      { hey: 'howdy', hello: 'howdy', 'you all': 'y’all', 'you guys': 'y’all', 'want to': 'wanna', 'going to': 'gonna', 'yes': 'yep', 'no': 'nope', 'very': 'mighty', 'really': 'real' },
      { 'how are you': 'how ya doin’', 'what are you doing': 'whatcha up to', 'about to': 'fixin’ to', 'over there': 'over yonder', 'come over': 'come on by', 'dinner': 'supper', 'children': 'young’uns', 'friend': 'buddy', 'thanks': 'much obliged' },
      { 'i am going to the': 'I’m headed to the', "i'm going to the": 'I’m headed to the', 'i am going to': 'I’m fixin’ to', "i'm going to": 'I’m fixin’ to', 'a little': 'a tad', tired: 'worn slap out', 'hurry up': 'get a move on', 'right now': 'right this minute', 'you': 'ya', 'your': 'yer' },
      { 'what are you doing': 'what in tarnation are ya doin’', 'a lot of': 'a whole mess of', 'a while': 'a spell', 'good': 'mighty fine', 'very': 'plumb', 'everyone': 'every last one of y’all' },
    ],
  },
  {
    name: 'Pirate', starts: ['Ahoy', 'Aye matey', 'Arrr', 'Avast, me hearties'],
    levels: [
      { hello: 'ahoy', hey: 'ahoy', yes: 'aye', no: 'nay', friend: 'matey', friends: 'mates', everyone: 'crew', money: 'gold', car: 'ship', 'okay': 'aye' },
      { 'what are you doing': 'what be ye up to', 'how are you': 'how fare ye', you: 'ye', your: 'yer', my: 'me', 'let’s go': 'let’s set sail', leave: 'set sail', home: 'port', food: 'grub', drink: 'grog' },
      { is: 'be', are: 'be', 'i am': 'I be', "i'm": 'I be', 'you are': 'ye be', 'where are you': 'where be ye', 'look': 'spy', stop: 'avast', 'right now': 'this instant', 'very': 'mighty' },
      { 'hello': 'ahoy there, me hearty', 'friends': 'hearties', 'the': 'th’', 'and': 'an’', 'of': 'o’', 'to': 'ta', 'quickly': 'smartly', 'good': 'fine as gold' },
    ],
  },
  {
    name: 'Text Speak', starts: [],
    levels: [
      { 'what are you doing': 'wyd', 'how are you': 'hru', 'let me know': 'lmk', 'right now': 'rn', 'be right back': 'brb', 'on my way': 'omw', 'i don’t know': 'idk', 'i love you': 'ily', 'talk to you later': 'ttyl', 'by the way': 'btw', 'as soon as possible': 'asap', 'thank you': 'ty', thanks: 'thx', hello: 'hi' },
      { 'you': 'u', 'your': 'ur', 'you’re': 'ur', 'are': 'r', 'please': 'pls', 'because': 'bc', 'okay': 'ok', 'message': 'msg', 'text': 'txt', 'people': 'ppl', 'really': 'rly', 'about': 'abt', 'sorry': 'sry' },
      { 'to': '2', 'too': '2', 'for': '4', 'before': 'b4', 'see': 'c', 'why': 'y', 'be': 'b', 'with': 'w/', 'and': '&', 'tonight': '2nite', 'tomorrow': 'tmrw', 'today': '2day', 'later': 'l8r' },
      { 'what': 'wat', 'when': 'wen', 'where': 'whr', 'this': 'dis', 'that': 'dat', 'the': 'da', 'good': 'gd', 'great': 'gr8', 'wait': 'w8', 'love': 'luv', 'okay': 'k', 'come': 'cm', 'here': 'hr', 'my': 'ma' },
    ],
  },
]

for (const style of styles) {
  style.bank = banks[style.name]
  Object.assign(style.levels[3], maxPhrases[style.name])
  style.voice = sentences[style.name]
  style.variations = variations[style.name]
}
