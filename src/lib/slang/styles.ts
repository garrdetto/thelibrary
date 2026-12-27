export type SlangRule = readonly [from: string, to: string, tier?: 1 | 2 | 3]

export type SlangStyle = {
  id: string
  label: string
  icon: string
  blurb: string
  group: 'Everyday' | 'Characters' | 'Old school' | 'Just for fun'
  rules: readonly SlangRule[]
  openers?: readonly string[]
  tails?: readonly string[]
  closers?: readonly string[]
  finish?: 'lower' | 'upper' | 'caveman' | 'emoji' | 'drop-period'
}

export const slangStyles: readonly SlangStyle[] = [
  {
    id: 'genz', label: 'Gen Z', icon: '💅', group: 'Everyday', blurb: 'No cap, it’s giving main character.',
    finish: 'drop-period',
    rules: [
      ['very', 'lowkey|highkey|mad'], ['really', 'deadass|fr|lowkey'], ['honestly', 'ngl|fr fr|deadass'], ['seriously', 'deadass|fr'],
      ['good', 'bussin|valid|fire'], ['great', 'bussin|elite|fire'], ['amazing', 'insane|so fire|elite'], ['awesome', 'fire|elite|goated'], ['cool', 'valid|fire|a vibe'],
      ['the best', 'the goat|top tier'], ['best', 'goated|top tier'], ['bad', 'mid|not it|cheugy'], ['terrible', 'so mid|actually tragic'], ['boring', 'mid|dry'], ['weird', 'sus|giving weird'], ['suspicious', 'sus'],
      ['friend', 'bestie|homie'], ['friends', 'besties|the squad'], ['buddy', 'bestie'], ['dude', 'bro|bestie'], ['guys', 'besties|chat'],
      ['funny', 'sending me|hilarious fr'], ['that is funny', 'i’m deceased|that sent me'], ['lol', 'lmaooo|💀'], ['haha', 'LMAO|💀💀'],
      ['i agree', 'real|so real|say less'], ['agreed', 'real|bet'], ['okay', 'bet|aight'], ['ok', 'bet|k'], ['yes', 'bet|fr|yessir'], ['sure', 'bet|say less'], ['no way', 'no shot|nah fr'],
      ['i am tired', 'i’m so cooked'], ['tired', 'cooked|dead'], ['exhausted', 'fully cooked'], ['in trouble', 'cooked'], ['embarrassing', 'cringe|so cringe'], ['embarrassed', 'lowkey dying'],
      ['beautiful', 'stunning fr|ate'], ['pretty', 'cute af|serving'], ['you look good', 'you ate|you’re serving'], ['stylish', 'drippy|serving looks'], ['outfit', 'fit|drip'], ['clothes', 'drip|fits'],
      ['jealous', 'pressed|salty'], ['angry', 'pressed|tight'], ['upset', 'in my feelings|pressed'], ['sad', 'in my feelings|down bad'], ['lying', 'capping'], ['lie', 'cap'], ['the truth', 'no cap'], ['i promise', 'no cap|on god'],
      ['crazy', 'unhinged|wild'], ['party', 'function|kickback'], ['hang out', 'link up|pull up'], ['come over', 'pull up'], ['going', 'pulling up'],
      ['excited', 'hyped|so pressed (good way)'], ['i love it', 'obsessed|this ate'], ['love', 'stan|am obsessed with'], ['money', 'bread|bands'], ['car', 'whip'],
      ['understand', 'get the vibe'], ['understood', 'heard|say less'], ['shocked', 'shook'], ['showing off', 'flexing'], ['show off', 'flex'],
      ['what is going on', 'what’s the tea'], ['gossip', 'tea'], ['news', 'tea'], ['for real', 'fr fr'], ['to be honest', 'tbh|ngl'], ['oh my god', 'omg|bruh'],
      ['i don’t know', 'idk|idek'], ['i do not know', 'idk|idek'], ['right now', 'rn'], ['by the way', 'btw'], ['talk to you later', 'ttyl'],
      ['goodbye', 'peace out|later'], ['hello', 'heyyy|yo'], ['hi', 'heyyy|yo'], ['thanks', 'ty|thank uuu'], ['thank you', 'ty bestie|thank uuu'],
      ['you', 'u', 2], ['your', 'ur', 2], ['you’re', 'ur', 2], ['you are', 'ur', 2], ['because', 'bc|cuz', 2], ['please', 'pls|plz', 2], ['probably', 'prolly', 2], ['what', 'wut', 3], ['people', 'ppl', 2], ['tonight', 'tn', 2], ['tomorrow', 'tmrw', 2],
    ],
    openers: ['ngl', 'bestie', 'okay so', 'not gonna lie', 'chat,', 'lowkey'],
    tails: [', no cap', ' fr', ' fr fr', ', it’s giving', ' and that’s on period', ', deadass', ' 💀', ', slay', ' ngl', ', periodt'],
  },
  {
    id: 'clueless', label: 'Clueless', icon: '🛍️', group: 'Everyday', blurb: 'Like, totally the mall-rat valley voice.',
    rules: [
      ['very', 'like, totally|super|so'], ['really', 'like, really|totally|so'], ['good', 'totally fab|majorly good'], ['great', 'totally fab|beyond'], ['amazing', 'beyond amazing|totally fab'],
      ['bad', 'tragic|so not okay'], ['ugly', 'a total Monet'], ['boring', 'so tragic|lame'], ['no', 'as if|ugh, no'], ['yes', 'totally|for sure'], ['okay', 'whatever|totally'],
      ['friend', 'bestie|girlfriend'], ['party', 'major party|bash'], ['shopping', 'mall therapy'], ['cute', 'adorbs|totally cute'], ['awesome', 'way cool|totally awesome'],
      ['annoying', 'so annoying, like seriously'], ['weird', 'random|totally random'], ['i think', 'I’m, like, pretty sure'], ['whatever', 'whatever!'], ['seriously', 'like, seriously'],
      ['outfit', 'look|ensemble'], ['phone', 'cell'], ['he said', 'he was like'], ['she said', 'she was like'], ['they said', 'they were like'], ['i said', 'I was like'],
    ],
    openers: ['Oh my gosh,', 'Like,', 'Okay, so,', 'Ugh,', 'Totally,'],
    tails: [', like, totally', ', as if', ', whatever', ', for sure', ', I’m just saying'],
  },
  {
    id: 'amish', label: 'Amish', icon: '🌾', group: 'Old school', blurb: 'Gentle plain speech from the farm.',
    rules: [
      ['you', 'thee', 2], ['your', 'thy', 2], ['you are', 'thou art', 2], ['yes', 'ja'], ['no', 'nee|no, no'], ['good', 'wonderful good|gut'], ['very', 'wonderful'], ['really', 'wonderful'],
      ['friend', 'neighbor'], ['friends', 'neighbors'], ['car', 'buggy'], ['drive', 'hitch up the buggy'], ['phone', 'telephone in the barn'], ['text', 'letter'], ['message', 'letter'], ['email', 'letter'],
      ['tv', 'woodstove'], ['party', 'barn raising'], ['hang out', 'visit a spell'], ['dinner', 'supper'], ['lunch', 'dinner'], ['food', 'good cooking'], ['cake', 'shoofly pie'], ['pizza', 'chicken pot pie'],
      ['tired', 'worn out from chores'], ['busy', 'busy with chores'], ['work', 'chores'], ['job', 'farm work'], ['early', 'before the rooster'], ['late', 'after milking'], ['tonight', 'after evening chores'],
      ['awesome', 'wonderful good'], ['cool', 'right nice'], ['thanks', 'danki'], ['thank you', 'danki'], ['hello', 'good day'], ['hi', 'good day'], ['goodbye', 'go with God'], ['bye', 'mach’s gut'],
    ],
    openers: ['Ach,', 'Well now,', 'Ja,', 'Neighbor,'],
    tails: [', ja', ', if the Lord wills', ', it’s wonderful good', ' after the milking'],
  },
  {
    id: 'pirate', label: 'Pirate', icon: '🏴‍☠️', group: 'Characters', blurb: 'Arr, salty sea talk.',
    rules: [
      ['hello', 'ahoy|avast'], ['hi', 'ahoy|yo-ho'], ['hey', 'ahoy'], ['yes', 'aye|aye aye'], ['no', 'nay'], ['my', 'me', 2], ['you', 'ye', 2], ['your', 'yer', 2], ['you are', 'ye be', 2], ['is', 'be', 3], ['are', 'be', 3], ['am', 'be', 3],
      ['friend', 'matey|bucko'], ['friends', 'crew|hearties'], ['buddy', 'matey'], ['money', 'doubloons|booty'], ['treasure', 'booty'], ['cash', 'pieces of eight'], ['car', 'ship'], ['house', 'quarters'], ['home', 'port'],
      ['boss', 'cap’n'], ['manager', 'quartermaster'], ['stop', 'belay'], ['look', 'spy'], ['food', 'grub|grog'], ['drink', 'grog'], ['beer', 'grog'], ['wow', 'shiver me timbers'], ['oh my god', 'blow me down'],
      ['great', 'shipshape'], ['good', 'fine|shipshape'], ['bad', 'scurvy|cursed'], ['stupid', 'barnacle-brained'], ['quickly', 'smartly'], ['fast', 'full sail'], ['steal', 'plunder'], ['take', 'commandeer'],
      ['the', 'th’', 3], ['for', 'fer', 3], ['of', 'o’', 3], ['going', 'sailin’', 2], ['coming', 'sailin’ in', 2],
    ],
    openers: ['Arr!', 'Ahoy!', 'Avast ye!', 'Yo-ho-ho!', 'Shiver me timbers!'],
    tails: [', matey', ', arr', ', ye scallywag', ', savvy?', ' on the high seas'],
    closers: ['Arr!', 'Yo-ho!', 'Savvy?'],
  },
  {
    id: 'cowboy', label: 'Cowboy', icon: '🤠', group: 'Characters', blurb: 'Yeehaw, ranch-hand drawl.',
    rules: [
      ['hello', 'howdy'], ['hi', 'howdy'], ['hey', 'howdy'], ['you all', 'y’all'], ['you guys', 'y’all'], ['everyone', 'all y’all'], ['friend', 'partner|pardner'], ['friends', 'partners'], ['buddy', 'pardner'],
      ['yes', 'yup|you betcha'], ['no', 'nope|no sir'], ['going to', 'fixin’ to'], ['about to', 'fixin’ to'], ['isn’t', 'ain’t'], ['is not', 'ain’t'], ['are not', 'ain’t'], ['very', 'mighty|real'], ['really', 'mighty|darn'],
      ['car', 'horse|trusty steed'], ['truck', 'stallion'], ['drive', 'ride'], ['house', 'ranch'], ['town', 'one-horse town'], ['boss', 'trail boss'], ['money', 'gold|bucks'], ['food', 'grub|vittles'], ['dinner', 'chuck'],
      ['great', 'finer than frog hair'], ['good', 'mighty fine'], ['angry', 'madder than a wet hen'], ['tired', 'plumb tuckered out'], ['fast', 'quicker than a jackrabbit'], ['crazy', 'loco'], ['wow', 'well I’ll be'],
      ['goodbye', 'happy trails'], ['bye', 'see ya down the trail'], ['thanks', 'much obliged'], ['thank you', 'much obliged'], ['going', 'headin’', 2], ['nothing', 'nothin’', 2], ['something', 'somethin’', 2], ['them', '’em', 3],
    ],
    openers: ['Well shoot,', 'Howdy, partner.', 'Yeehaw!', 'Well I’ll be,'],
    tails: [', partner', ', y’all', ', I reckon', ' down at the ranch', ', yeehaw'],
    closers: ['Yeehaw!', 'Happy trails.'],
  },
  {
    id: 'shakespeare', label: 'Shakespeare', icon: '🎭', group: 'Old school', blurb: 'Hark, Elizabethan flourish.',
    rules: [
      ['you', 'thou|thee'], ['your', 'thy'], ['yours', 'thine'], ['you are', 'thou art'], ['are you', 'art thou'], ['do you', 'dost thou'], ['have you', 'hast thou'], ['you have', 'thou hast'], ['you will', 'thou shalt'],
      ['hello', 'good morrow'], ['hi', 'well met'], ['hey', 'hail'], ['goodbye', 'fare thee well|adieu'], ['bye', 'adieu'], ['yes', 'aye|verily'], ['no', 'nay'], ['really', 'verily|truly'], ['very', 'most'], ['maybe', 'perchance'], ['perhaps', 'perchance'],
      ['friend', 'good fellow|noble friend'], ['friends', 'good gentles'], ['idiot', 'beef-witted knave'], ['jerk', 'knave|varlet'], ['stupid', 'fat-kidneyed|addle-pated'], ['before', 'ere'], ['why', 'wherefore'], ['where', 'whither'], ['here', 'hither'], ['there', 'thither'],
      ['soon', 'anon'], ['tonight', 'this night'], ['tomorrow', 'on the morrow'], ['party', 'revel|feast'], ['food', 'victuals'], ['drink', 'mead|ale'], ['phone', 'speaking-glass'], ['text', 'missive'], ['message', 'missive'],
      ['love', 'adore'], ['beautiful', 'fair'], ['great', 'most excellent'], ['good', 'goodly'], ['wow', 'zounds|marry'], ['oh my god', 'by my troth'], ['listen', 'hark'], ['look', 'behold'], ['does', 'doth', 2], ['has', 'hath', 2], ['it is', '’tis', 2], ['it was', '’twas', 2], ['often', 'oft', 2],
    ],
    openers: ['Hark!', 'Forsooth,', 'Prithee,', 'Lo,', 'Verily,'],
    tails: [', forsooth', ', I prithee', ', good gentle', ', by my troth'],
  },
  {
    id: 'surfer', label: 'Surfer', icon: '🏄', group: 'Characters', blurb: 'Gnarly, beach-bum chill.',
    rules: [
      ['hello', 'yo|aloha'], ['hi', 'yo dude'], ['hey', 'yo'], ['goodbye', 'catch ya on the flip side|hang loose'], ['bye', 'later, brah'], ['friend', 'brah|dude'], ['friends', 'the dudes'], ['buddy', 'brah'],
      ['good', 'gnarly|rad'], ['great', 'epic|totally tubular'], ['amazing', 'mega gnarly'], ['awesome', 'stoked|radical'], ['cool', 'rad|tubular'], ['bad', 'bogus|a wipeout'], ['very', 'mega|totally'], ['really', 'totally'],
      ['excited', 'stoked'], ['happy', 'stoked'], ['relax', 'chill, brah'], ['calm down', 'hang loose'], ['tired', 'wiped out'], ['failed', 'wiped out'], ['crazy', 'gnarly'], ['beginner', 'kook'], ['car', 'woodie'],
      ['work', 'the grind'], ['party', 'beach bonfire'], ['yes', 'totally|for sure, dude'], ['no', 'no way, brah'], ['wow', 'whoa|cowabunga'],
    ],
    openers: ['Duuude,', 'Whoa,', 'Brah,', 'Cowabunga!'],
    tails: [', dude', ', brah', ', totally', ', for sure', ', hang loose'],
  },
  {
    id: 'noir', label: 'Noir detective', icon: '🕵️', group: 'Characters', blurb: 'Rain on the window, trouble at the door.',
    rules: [
      ['man', 'mug|fella'], ['woman', 'dame'], ['friend', 'pal'], ['buddy', 'pal'], ['police', 'the coppers'], ['cop', 'flatfoot'], ['money', 'dough|clams'], ['dollars', 'clams'], ['gun', 'heater'], ['car', 'jalopy'],
      ['phone', 'blower'], ['text', 'wire'], ['message', 'wire'], ['house', 'joint'], ['bar', 'gin joint'], ['coffee', 'joe|java'], ['problem', 'trouble'], ['problems', 'trouble'], ['angry', 'sore'], ['scared', 'yellow'],
      ['understand', 'get the picture'], ['tired', 'beat'], ['night', 'long night'], ['rain', 'the city’s tears'], ['secret', 'angle'], ['lie', 'line'], ['idiot', 'sap'], ['goodbye', 'so long'], ['yes', 'sure thing'], ['no', 'nothin’ doing'],
    ],
    openers: ['The rain kept falling.', 'It was a long night.', 'Listen, see,', 'I knew trouble when I saw it.'],
    tails: [', see', ', sweetheart', ' in this rotten town', ', and the rain kept falling'],
    closers: ['The city never sleeps.', 'That’s the way it goes.', 'Case closed.'],
  },
  {
    id: 'announcer', label: 'Sports announcer', icon: '🎙️', group: 'Just for fun', blurb: 'Play-by-play hype for every little thing.',
    rules: [
      ['good', 'a highlight-reel'], ['great', 'an all-time great'], ['amazing', 'UNBELIEVABLE'], ['awesome', 'electrifying'], ['win', 'take the W'], ['won', 'took it home'], ['lost', 'came up short'], ['tried', 'took a shot at'],
      ['going', 'driving down the field'], ['coming', 'charging in'], ['leave', 'head to the locker room'], ['left', 'headed for the locker room'], ['eat', 'refuel'], ['sleep', 'take a timeout'], ['friend', 'teammate'], ['friends', 'the whole roster'],
      ['wow', 'OH MY'], ['yes', 'AND IT’S GOOD'], ['no', 'flag on the play'], ['later', 'in the second half'], ['tonight', 'in tonight’s matchup'], ['work', 'the big game'], ['plan', 'game plan'], ['mistake', 'fumble'],
    ],
    openers: ['And here we go!', 'Folks, you won’t believe this!', 'Ladies and gentlemen!', 'What a play!'],
    tails: [' and the crowd goes WILD', ', folks', ', what a moment', ' at the buzzer'],
    closers: ['BOOM!', 'He could go all the way!', 'Unbelievable!', 'What a finish!'],
  },
  {
    id: 'corporate', label: 'Corporate buzzwords', icon: '💼', group: 'Just for fun', blurb: 'Let’s circle back and synergize.',
    rules: [
      ['talk', 'sync|touch base'], ['meet', 'connect offline'], ['meeting', 'alignment session'], ['later', 'at a later cadence'], ['think about', 'ideate on'], ['idea', 'value proposition'], ['ideas', 'learnings'], ['plan', 'roadmap'],
      ['help', 'support bandwidth'], ['busy', 'at capacity'], ['time', 'bandwidth'], ['work together', 'synergize'], ['problem', 'opportunity'], ['problems', 'pain points'], ['change', 'pivot'], ['fix', 'remediate'], ['use', 'leverage'],
      ['good', 'value-add'], ['great', 'best-in-class'], ['big', 'enterprise-grade'], ['small', 'low-hanging'], ['easy', 'low-hanging fruit'], ['done', 'actioned'], ['ask', 'ask (noun)'], ['dinner', 'working dinner'], ['party', 'team-building offsite'],
      ['friend', 'stakeholder'], ['friends', 'key stakeholders'], ['boss', 'leadership'], ['yes', 'aligned'], ['no', 'not in scope'], ['agree', 'are aligned'], ['understand', 'have visibility'],
    ],
    openers: ['Per my last message,', 'Quick win:', 'Just to level-set,', 'Circling back,', 'Looping you in:'],
    tails: [' going forward', ', moving the needle', ', at the end of the day', ' to drive engagement', ', let’s take this offline'],
    closers: ['Let’s circle back.', 'Thoughts?', 'Happy to sync.'],
  },
  {
    id: 'gamer', label: 'Gamer', icon: '🎮', group: 'Everyday', blurb: 'GG, chat. Respawning soon.',
    rules: [
      ['good', 'OP|cracked'], ['great', 'goated|cracked'], ['bad', 'trash|nerfed'], ['easy', 'ez|free win'], ['hard', 'sweaty|nightmare mode'], ['win', 'clutch the W'], ['won', 'got the dub'], ['lost', 'got rekt|took an L'],
      ['leave', 'log off|alt-f4'], ['left', 'rage quit'], ['sleep', 'AFK for a bit'], ['eat', 'grab some health potions'], ['food', 'loot|health packs'], ['money', 'gold|coins'], ['friend', 'duo|teammate'], ['friends', 'the squad'],
      ['start', 'spawn in'], ['try again', 'respawn'], ['upgrade', 'level up'], ['boss', 'final boss'], ['mistake', 'misplay'], ['lucky', 'RNG blessed'], ['unlucky', 'RNG cursed'], ['angry', 'tilted'], ['annoyed', 'tilted'],
      ['good game', 'GG'], ['wait', 'brb'], ['be right back', 'brb'], ['thanks', 'ty'], ['wow', 'poggers'], ['nice', 'nice one|W'], ['yes', 'W|bet'], ['no', 'L|negative'],
    ],
    openers: ['GG,', 'Yo chat,', 'Okay boys,', 'No way,'],
    tails: [', GG', ', no scope', ' fr', ' (skill issue)', ', ez'],
    closers: ['GG.', 'Respawning.', 'Skill issue.'],
  },
  {
    id: 'caveman', label: 'Caveman', icon: '🦴', group: 'Just for fun', blurb: 'Me talk simple. Rock good.',
    finish: 'caveman',
    rules: [
      ['i am', 'me'], ['i’m', 'me'], ['i will', 'me'], ['i’ll', 'me'], ['i', 'me'], ['my', 'me'], ['mine', 'me'], ['you are', 'you'], ['you’re', 'you'], ['we', 'tribe'], ['us', 'tribe'],
      ['good', 'good. ugh good'], ['great', 'big good'], ['bad', 'no good'], ['very', 'big'], ['really', 'big'], ['food', 'meat|mammoth'], ['dinner', 'meat time'], ['lunch', 'meat time'], ['eat', 'eat meat'],
      ['car', 'rock wheel'], ['phone', 'talk rock'], ['text', 'cave scratch'], ['message', 'cave scratch'], ['house', 'cave'], ['home', 'cave'], ['work', 'hunt'], ['money', 'shiny rock'], ['friend', 'tribe friend'], ['fire', 'FIRE'],
      ['hello', 'ugh'], ['hi', 'ugh'], ['yes', 'ugh yes'], ['no', 'ugh no'], ['thanks', 'grunt'], ['tomorrow', 'next sun'], ['tonight', 'when moon'], ['later', 'after sun move'], ['think', 'brain think'],
    ],
    openers: ['Ugh.', 'Oog.', 'Hmm. Me think.'],
    tails: [', ugh', ', oog', ', rock good'],
  },
  {
    id: 'robot', label: 'Robot', icon: '🤖', group: 'Just for fun', blurb: 'BEEP BOOP. PROCESSING HUMAN WORDS.',
    finish: 'upper',
    rules: [
      ['hello', 'greetings, human'], ['hi', 'greetings'], ['hey', 'greetings'], ['goodbye', 'powering down'], ['bye', 'shutting down'], ['yes', 'affirmative'], ['no', 'negative'], ['okay', 'acknowledged'], ['ok', 'acknowledged'], ['think', 'compute'], ['know', 'have data on'],
      ['feel', 'detect'], ['love', 'assign high priority to'], ['like', 'calculate a preference for'], ['happy', 'operating at full capacity'], ['sad', 'low on battery'], ['tired', 'low on battery'], ['sleep', 'enter sleep mode'], ['eat', 'recharge'], ['food', 'fuel'],
      ['friend', 'fellow unit'], ['friends', 'fellow units'], ['people', 'humans'], ['person', 'human'], ['brain', 'CPU'], ['remember', 'store in memory'], ['forgot', 'experienced data loss'], ['mistake', 'error'], ['problem', 'malfunction'], ['wait', 'buffering'],
    ],
    openers: ['BEEP BOOP.', 'PROCESSING.', 'SYSTEM ONLINE.', 'INITIATING RESPONSE.'],
    tails: [' (BEEP)', ' (BOOP)', ' (COMPUTING)'],
    closers: ['BEEP.', 'BZZT.', 'END TRANSMISSION.'],
  },
  {
    id: 'royal', label: 'Royal decree', icon: '👑', group: 'Old school', blurb: 'By order of the Crown.',
    rules: [
      ['i', 'we'], ['me', 'us'], ['my', 'our royal'], ['i am', 'we are'], ['i’m', 'we are'], ['do you want to', 'dost thou wish to'], ['want to', 'wish to'], ['want', 'desire'], ['need', 'require'], ['you', 'thee'], ['friend', 'loyal subject'], ['friends', 'the royal court'],
      ['house', 'palace'], ['home', 'castle'], ['room', 'chambers'], ['car', 'royal carriage'], ['dinner', 'royal banquet'], ['food', 'the royal feast'], ['party', 'grand ball'], ['money', 'the royal treasury'], ['phone', 'royal messenger'], ['text', 'proclamation'],
      ['good', 'most agreeable'], ['great', 'magnificent'], ['bad', 'treasonous'], ['annoying', 'most vexing'], ['now', 'at once'], ['please', 'by royal command'], ['ok', 'so it is written'], ['okay', 'so it shall be'], ['yes', 'so be it'], ['no', 'the Crown forbids it'],
    ],
    openers: ['Hear ye, hear ye!', 'By order of the Crown,', 'Let it be known:'],
    tails: [', by royal decree', ', so it is written', ', and so it shall be'],
    closers: ['So it is written, so it shall be done.', 'Long live the Crown!'],
  },
  {
    id: 'boomer', label: 'Boomer', icon: '📰', group: 'Everyday', blurb: 'Back in my day, we called first.',
    rules: [
      ['phone', 'telephone'], ['text', 'call'], ['texting', 'calling'], ['internet', 'the World Wide Web'], ['online', 'on the computer'], ['app', 'program'], ['email', 'e-mail'], ['tv', 'the tube'], ['movie', 'picture show'],
      ['cool', 'neat-o|groovy'], ['awesome', 'swell|far out'], ['great', 'swell|dandy'], ['good', 'fine and dandy'], ['bad', 'a crying shame'], ['expensive', 'highway robbery'], ['money', 'hard-earned money'], ['work', 'an honest day’s work'],
      ['tired', 'beat'], ['friend', 'pal'], ['kids', 'whippersnappers'], ['young people', 'kids these days'], ['lol', 'LOL (lots of love)'], ['love', 'love (LOL)'], ['thanks', 'thank you kindly'],
    ],
    openers: ['Back in my day,', 'Well, I’ll tell you what,', 'Now listen here,'],
    tails: [', and we were grateful', ' back in my day', ', I’ll tell you that much'],
    closers: ['Call me sometime.', 'Sent from my iPad.', 'Love, Dad.'],
  },
  {
    id: 'oldradio', label: 'Old-timey radio', icon: '📻', group: 'Old school', blurb: 'Gee whiz, 1940s broadcast.',
    rules: [
      ['great', 'swell|the bee’s knees'], ['good', 'swell|aces'], ['awesome', 'the cat’s pajamas'], ['amazing', 'gee-whillikers'], ['cool', 'swell'], ['wow', 'gee whiz|golly'], ['oh my god', 'jeepers creepers'], ['bad', 'a real drag'],
      ['money', 'clams|bucks'], ['friend', 'pal|chum'], ['friends', 'chums'], ['guy', 'fella'], ['man', 'fella'], ['car', 'automobile'], ['phone', 'telephone'], ['text', 'telegram'], ['message', 'telegram'], ['party', 'shindig'], ['dance', 'jitterbug'],
      ['yes', 'you bet'], ['no', 'nix'], ['crazy', 'screwy'], ['stupid', 'a real knucklehead'], ['nonsense', 'baloney'], ['lie', 'baloney'], ['goodbye', 'toodle-oo'], ['bye', 'so long'],
    ],
    openers: ['Gee whiz, folks!', 'Good evening, ladies and gentlemen!', 'Golly!', 'And now, a word from our sponsor:'],
    tails: [', see', ', folks', ', and how', ' — stay tuned'],
    closers: ['Stay tuned!', 'Swell!', 'And that’s the news.'],
  },
  {
    id: 'butler', label: 'Posh butler', icon: '🎩', group: 'Characters', blurb: 'Very good, sir. Shall I fetch the tea?',
    rules: [
      ['hello', 'good day'], ['hi', 'good afternoon'], ['hey', 'I say'], ['yes', 'indeed|quite so'], ['no', 'I’m afraid not'], ['okay', 'very good'], ['ok', 'very good'], ['thanks', 'most obliged'], ['thank you', 'I am most grateful'],
      ['good', 'splendid'], ['great', 'positively splendid'], ['awesome', 'rather marvellous'], ['cool', 'rather smart'], ['bad', 'dreadful'], ['terrible', 'simply ghastly'], ['very', 'rather|frightfully'], ['really', 'terribly'],
      ['food', 'refreshments'], ['dinner', 'supper service'], ['lunch', 'luncheon'], ['snack', 'a light repast'], ['drink', 'a spot of tea'], ['coffee', 'a spot of tea'], ['house', 'manor'], ['car', 'the Bentley'], ['party', 'soirée'],
      ['do you want to', 'would you care to'], ['want to', 'should like to'], ['want', 'fancy'], ['need', 'require'], ['get', 'fetch'], ['bathroom', 'powder room'], ['phone', 'telephone'], ['friend', 'esteemed acquaintance'], ['crazy', 'most irregular'], ['wow', 'good heavens'],
    ],
    openers: ['If I may,', 'Pardon the intrusion,', 'Very good.', 'Ahem.'],
    tails: [', if I may say so', ', sir', ', madam', ', I daresay'],
    closers: ['Shall I fetch the tea?', 'Will that be all?'],
  },
  {
    id: 'emoji', label: 'Emoji overload', icon: '🤩', group: 'Just for fun', blurb: 'Every feeling gets a little picture ✨',
    finish: 'emoji',
    rules: [
      ['love', 'love ❤️'], ['happy', 'happy 😄'], ['sad', 'sad 😢'], ['angry', 'angry 😤'], ['laugh', 'laugh 😂'], ['funny', 'funny 🤣'], ['lol', 'lol 😂'], ['cool', 'cool 😎'], ['party', 'party 🎉'], ['birthday', 'birthday 🎂'],
      ['food', 'food 🍕'], ['pizza', 'pizza 🍕'], ['coffee', 'coffee ☕'], ['dinner', 'dinner 🍽️'], ['beer', 'beer 🍺'], ['money', 'money 💰'], ['car', 'car 🚗'], ['home', 'home 🏠'], ['work', 'work 💼'], ['sleep', 'sleep 😴'], ['tired', 'tired 🥱'],
      ['dog', 'dog 🐶'], ['cat', 'cat 🐱'], ['fire', 'fire 🔥'], ['hot', 'hot 🥵'], ['cold', 'cold 🥶'], ['yes', 'yes ✅'], ['no', 'no ❌'], ['ok', 'ok 👌'], ['okay', 'okay 👌'], ['thanks', 'thanks 🙏'], ['thank you', 'thank you 🙏'],
      ['great', 'great 🙌'], ['good', 'good 👍'], ['wow', 'wow 🤯'], ['sorry', 'sorry 🥺'], ['music', 'music 🎶'], ['phone', 'phone 📱'], ['tonight', 'tonight 🌙'], ['morning', 'morning ☀️'], ['game', 'game 🎮'], ['gym', 'gym 💪'],
    ],
    tails: [' ✨', ' 💯', ' 🙌', ' 😂', ' 🔥', ' 💀'],
    closers: ['✨✨✨', '💯💯', '🙌'],
  },
]

export const defaultStyleId = 'genz'

export const strengthLabels = ['Mild', 'Light', 'Medium', 'Strong', 'Max'] as const

export function findStyle(id: string): SlangStyle {
  return slangStyles.find(style => style.id === id) ?? slangStyles[0]
}
