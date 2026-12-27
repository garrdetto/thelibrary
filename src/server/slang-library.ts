import type { PhraseBank } from '../lib/slang.js'

const names = ["Ghetto", "African", "Fruity", "Stupid", "Chinese", "Amish", "Gen Z", "Southern", "Pirate", "Text Speak", "Pro"]
const banks: Record<string, PhraseBank> = Object.fromEntries(names.map(name => [name, { actions: [], frames: [], replies: [] }]))

function add(kind: keyof PhraseBank, aliases: string, columns: string[]) {
  const inputs = aliases.split('|')
  names.forEach((name, i) => banks[name][kind].push([inputs, columns[i].split('|')]))
}

add("frames", "let's|let us|we should|lets", [
  "let's just $|we oughta $|fuck it, let's $|let's get off our asses and $",
  "let us $ then|we should $ o|my friend, let us $|see ehn, we should $",
  "darling, let's $|I vote we $|babe, the move is to $|diva, cancel the debate, let's $",
  "let's, uh, $|I had a thought, we should $|wait, idea, let's $|brain just loaded, let's $",
  "wet's $|we shouwd $|we weawwy shouwd $|hewe's da pwan, wet's $",
  "let us $|we ought to $|what say we $|come, good friend, let us $",
  "let's $ fr|my vote is we $|lowkey let's $|new side quest, let's $",
  "let's go on and $|reckon we oughta $|we might as well go ahead and $|c'mon now, let's you and me $",
  "let's $|I say we $, matey|all hands, let's $|hoist the colors, we ought to $",
  "lets $|we shld $|lets go n $|idea, lets $",
  "I suggest we $|let's plan to $|I propose we $|my recommendation is that we $"
])

add("frames", "do you want to|do you wanna|want to|wanna|would you like to|are you down to", [
  "you tryna $|you down to $ or nah|you tryna fuckin $|yo ass down to $",
  "you want to $ abi|shall we $ then|how about we $ o|tell me now, you want to $",
  "babe, wanna $|shall we be iconic and $|darling, are you in the mood to $|be honest, diva, are we feeling cute enough to $",
  "wanna, um, $|would you wanna, like, $|wait, did you wanna $|is the thing you wanna do, uh, $",
  "wanna $|wouwd you wike to $|awe you down to $|weawwy wanna $",
  "wouldst thou $|hast thou a mind to $|art thou inclined to $|pray tell, wouldst thou care to $",
  "down to $|are we tryna $|vibe check, wanna $|be so fr, are you down to $",
  "wanna go on and $|you got a mind to $|you feelin' like you wanna $|what d'you say, wanna $",
  "care to $, mate|be ye keen to $|would ye $, me hearty|what say ye, ready to $",
  "wna $|u down 2 $|wanna $ or nah|u tryna $",
  "would you like to $|are you interested in making plans to $|would you be interested in an opportunity to $|would you care to $"
])

add("frames", "i want to|i wanna|i would like to|i'd like to|i really want to", [
  "I'm tryna $|I got the urge to $|I wanna fuckin $|shit, all I wanna do is $",
  "I want to $ o|me, I want to $|I would like to $ sha|see, my own wish is to $",
  "I'm in the mood to $|darling, I'm dying to $|my heart says $|babe, my entire personality right now is wanting to $",
  "I kinda wanna $|I wanna, uh, $|wait, I know what I want, I wanna $|oh right, the thing I wanna do is $",
  "I wanna $|I'd wike to $|I weawwy wanna $|what I weawwy want is to $",
  "I wish to $|I have a mind to $|I should dearly like to $|my heart is set upon a chance to $",
  "tryna $|lowkey wanna $|need to $ so bad|the urge to $ is unreal",
  "I'd sure like to $|I'm itchin' to $|reckon I wanna $|I've got a hankerin' to $",
  "I've a mind to $|I fancy a chance to $|me heart longs to $|blow me down, I'd give a doubloon to $",
  "wna $|i wanna $|i wnt 2 $|rly wna $",
  "I would like to $|I am interested in finding time to $|I hope to $|my preference is to $"
])

add("frames", "i don't want to|i do not want to|i don't wanna|i dont wanna|i dont want to", [
  "I ain’t tryna $|I ain’t down to $|fuck that, I don't wanna $|hell nah, I ain’t bout to $",
  "I don't want to $ o|me, I don't wish to $|I have no mind to $ sha|as for me, I don't want to $",
  "I'd rather not $|darling, I'm not in the mood to $|babe, I have zero desire to $|the very last thing I want is to $",
  "I don't wanna, uh, $|wait, no, I don't wanna $|I kinda, like, do not wanna $|my brain says nope to the idea of trying to $",
  "I don't wanna $|I'd wathew not $|I weawwy don't wanna $|nope, I have zewo desiwe to $",
  "I wish not to $|I would rather not $|I have no wish to $|I have no mind whatsoever to $",
  "not tryna $|lowkey don't wanna $|zero interest in trying to $|respectfully I do NOT wanna $",
  "I ain't lookin' to $|I'd just as soon not $|I sure don't wanna $|I ain't got a lick of desire to $",
  "I've no wish to $|I care not to $|nay, I've no mind to $|I'd sooner swab the deck than $",
  "dont wna $|i dont wanna $|nt tryna $|dnt wnt 2 $",
  "I would prefer not to $|I have no interest in making plans to $|I would rather not $|my preference is to avoid having to $"
])

add("frames", "i need to|i have to|i gotta|i've got to|i must", [
  "I gotta $|I needa $|I gotta fuckin $|shit, I gotta get my ass in gear and $",
  "I have to $ o|I must $ sha|me, I need to $|this one is a must, I have to $",
  "I simply must $|babe, I have to $|darling, I absolutely need to $|it's a whole production, but I've got to $",
  "I gotta, uh, $|right, I have to $|wait, I'm supposed to $|oh, that's what I gotta do, $",
  "I gotta $|I weawwy need to $|I absowutewy have to $|I witewawwy gotta $",
  "I must $|I needs must $|it falls to me to $|I am duty bound to $",
  "gotta $|actually have to $|fr I need to $|mandatory side quest, gotta $",
  "I gotta go on and $|I've got to $|I sure enough need to $|there ain't no gettin' around it, I gotta $",
  "I must $, mate|I be needin’ to $|it's me duty to $|blast it all, I've got to $",
  "gotta $|i need 2 $|i hv 2 $|g2 $",
  "I need to $|I have to $|it is necessary for me to $|I am required to $"
])

add("frames", "can you|could you|would you|will you|can you please|could you please|please", [
  "can you $ for me|you mind takin a sec to $|do me a solid and $|yo, hook my ass up and $",
  "please, can you $|can you $ please|my friend, kindly $|I beg you, can you $",
  "be a gem and $|darling, could you $|do a diva a favor and $|sweetheart, be an absolute angel and $",
  "can you, uh, $|could you do the thing and $|wait, can you maybe $|tiny question I almost forgot, can you $",
  "can you $|couwd you pwease $|do me a favow and $|pwetty pwease, couwd you $",
  "wilt thou $|prithee, $|wouldst thou kindly $|I pray thee, $",
  "can u $|any chance u can $|bestie pls $|need a clutch assist, can u $",
  "can ya $|wouldja mind helpin' me out and tryin' to $|could you go on and $|be a dear and $",
  "can ye $|lend a hand and $|be a good mate and $|would ye be so kind as to $",
  "can u $|pls $|cld u $|plz can u $",
  "could you please $|would you be able to $|would you mind taking a moment to $|may I ask you to $"
])

add("frames", "i'm going to|i am going to|i'm gonna|i am gonna|im gonna|im going to", [
  "I'ma $|I'm finna $|I'm bout to fuckin $|shit, I'ma go ahead and $",
  "I will $ o|me, I'm going to $|I shall $ sha|see ehn, I am going to $",
  "I'm going to $|darling, I'm about to $|babe, watch me $|cue the spotlight, I'm gonna $",
  "I'm gonna, uh, $|so I think, wait, I'm gonna $|right, the plan is I'm gonna $|oh yeah, I remember, I'm gonna $",
  "I'm gonna $|I'm weady to $|I'm weawwy gonna $|hewe I go, I'm gonna $",
  "I shall $|I mean to $|I intend to $|it is my intention to $",
  "gonna $|about to $ fr|plot update, I'm gonna $|entering my era where I $",
  "I'm gonna go on and $|I'm fixin' to $|I'm about to go ahead and $|reckon I'm gonna mosey along and $",
  "I shall $, matey|I be set to $|mark me words, I'll $|by thunder, I'm bound to $",
  "ima $|im gonna $|i plan 2 $|bout 2 $",
  "I plan to $|I intend to $|I am going to $|my plan is to $"
])

add("frames", "i can't|i cannot|i cant|i won't be able to|i am unable to", [
  "I can't $|ain't no way I can $|I can't fuckin $|no way in hell I can $",
  "I can't $ o|me, I cannot $|it isn't possible for me to $|my friend, I really cannot $",
  "I can't $, babe|darling, I'm unable to $|tragically, I can't $|the drama of it all, I literally cannot $",
  "I can't, uh, $|wait, I'm not able to $|so that's a thing I can't do, $|turns out I, um, can't $",
  "I can't $|I weawwy can't $|I am unabwe to $|dewe's no way I can $",
  "I cannot $|I am unable to $|it is beyond me to $|alas, it is not in my power to $",
  "can't $|literally can't $|no shot I can $|I'm cooked, can't $",
  "I can't rightly $|I just can't $|ain't no way I can $|I can't for the life of me $",
  "I can't $, mate|I be unable to $|alas, I can't $|blast the luck, there's no way I can $",
  "cant $|i cnt $|nt able 2 $|no way i can $",
  "I am unable to $|I cannot $|unfortunately, I am unable to $|it will not be possible for me to $"
])

add("replies", "i am broke|i'm broke|im broke|i have no money|i'm out of money|im out of cash", [
  "my pockets hurt|my pockets on E|I ain't got shit in my wallet|I'm broke as fuck",
  "my money has finished|nothing left in my pocket o|my account is empty sha|even my wallet is begging",
  "I'm financially unavailable|my card needs a moment|my budget is giving zero|my bank account just filed for emotional support",
  "I'm out of, uh, money|my money went missing, all of it|I have like zero dollars, I counted|I checked both pockets and found my hands",
  "I'm bwoke|I'm outta money|my wawwet's empty|I'm fwatt out bwoke",
  "I have no coin|my purse is empty|I have nary a penny|there's not a farthing to my name",
  "funds are cooked|balance giving zero|in my broke era|financially in the trenches",
  "I'm flat broke|I ain't got a dime|I'm plumb outta cash|I ain't got two nickels to rub together",
  "out of gold|me purse be empty|not a doubloon left|me treasure chest holds naught but air",
  "im broke|no $$|outta cash|0 funds rn",
  "I have no funds available|I'm out of funds|my available balance is zero|I have no money left"
])

add("replies", "i am exhausted|i'm exhausted|im exhausted|i'm so tired|i am so tired|im so tired|i am worn out|i'm worn out", [
  "I'm beat|I'm all the way spent|I'm tired as hell|my ass is fuckin drained",
  "I am tired o|my strength has finished|body no longer agrees with me|see how tired I am, even rest needs rest",
  "I'm absolutely spent|beauty sleep is overdue|this diva is running on fumes|someone unzip me from this day",
  "I'm so sleepy I forgot the word|my brain needs a nap|I'm tired in the thinking part too|I just yawned halfway through a yawn",
  "I'm wown out|I'm weawwy tiwed|I'm totawwy dwained|I'm wunnin on fumes",
  "I am weary|I am quite spent|my strength is nearly gone|I am weary to the bone",
  "I'm cooked|battery at one percent|brain fully offline|operating on a single pixel of energy",
  "I'm tuckered out|I'm wore slap out|I'm dead on my feet|I'm too tired to holler",
  "I'm spent|me legs be jelly|I'm fit for me hammock|I've barely the strength to lift a sail",
  "so tired|im wiped|no energy rn|dead tired atm",
  "I'm exhausted|I'm feeling very tired|I have very little energy left|I'm completely worn out"
])

add("replies", "i'm running late|im running late|i am running late|i'm going to be late|i will be late|i'll be late|im gonna be late", [
  "I'm runnin behind|I'ma be late|my ass runnin late|shit, I ain't gon make it on time",
  "I'm running behind o|I will reach late|time has gone ahead of me|I won't make it on time sha",
  "I'm behind schedule, babe|I'll be making a late entrance|fashionably late, emphasis on late|the grand entrance has been delayed",
  "I'm late, I think, yeah late|I lost track of the clock, running late|time got ahead of me again, gonna be late|I did the time math wrong, I'll be late",
  "I'm wunnin wate|I'ww be wate|I'm behind scheduwe|not gonna make it on time, I'm wate",
  "I shall be late|I am behind my appointed time|I shall not arrive in time|alas, my arrival will be delayed",
  "running late fr|ETA slipped|punctuality left the chat, I'm late|on time is officially off the table",
  "I'm runnin' behind|gonna be a little late|I'm behind the clock|I ain't gonna get there on time",
  "I'm behind schedule, mate|I'll make port late|me arrival be delayed|I'll miss the tide, I'll be late",
  "running l8|gonna b late|im l8|wont b on time",
  "I'm running behind schedule|I'll arrive late|I expect to arrive later than planned|I will not arrive on time"
])

add("replies", "are we still on|are we still meeting|are we still doing this|are we still getting together", [
  "we still locked in|we still linkin or what|we still on for this shit|we still makin this shit happen or nah",
  "our plan still stands abi|are we still meeting o|hope we are still on sha|my friend, is our arrangement still standing",
  "are we still on, babe|is our little rendezvous still happening|darling, is the plan still alive|diva, are we still making an appearance",
  "wait, are we still on|we're still doing the thing, right|uh, is the plan still the plan|hold on, are we meeting or did I miss a chapter",
  "awe we stiww on|stiww meeting|is da pwan stiww on|awe we weawwy stiww doing dis",
  "does our plan hold|are we still to meet|shall we meet as agreed|pray tell, does our arrangement stand",
  "still on fr|plan still locked|we still doing the thing or nah|is the plan alive in the group chat",
  "we still on for it|we still gettin' together|that plan still good with you|we still fixin' to meet up",
  "course still set|be we still meeting|does our pact hold|are we still bound for the rendezvous",
  "still on|we still mtg|plan still gd|still mtg or nah",
  "are our plans confirmed|are we still meeting as planned|could you confirm our plans|does our arrangement still stand"
])

add("replies", "are you serious|are you for real|are you being serious|are u serious|you serious|r u serious", [
  "you for real|you deadass|you bullshittin me|you fuckin serious right now",
  "you mean it|are you serious o|you mean this thing abi|wait first, is it serious like this",
  "babe, seriously|are you actually serious, darling|tell me you're kidding, diva|hold my lashes, are you for real",
  "wait, seriously|was that the serious voice|am I supposed to be laughing or is this real|hang on, is this the joke or are we serious",
  "awe you sewious|you fow weaw|awe you weawwy sewious|wait, you fow weaw wight now",
  "art thou in earnest|dost thou mean it|speakest thou in earnest|art thou jesting or in earnest",
  "fr|be so fr|r u actually serious rn|chat is this real",
  "you for real|you pullin' my leg|you mean to tell me you're serious|are you bein' dead serious right now",
  "ye mean it|be ye serious|are ye spinning a yarn|by the seven seas, be ye in earnest",
  "u srs|fr tho|r u fr|srsly rn",
  "do you mean that|are you being serious|could you confirm that you mean this|is that your sincere position"
])

add("replies", "keep it a secret|don't tell anyone|do not tell anyone|dont tell anybody|don't tell anybody|keep this between us|keep it between us", [
  "keep that on the low|don't run ya mouth|keep that shit between us|don't tell a fuckin soul",
  "let it stay between us|please don't tell anybody o|keep this one to yourself sha|let it end here between me and you",
  "lips sealed, babe|this tea stays with us|darling, keep the lid on this one|this gossip is under a strict embargo, diva",
  "don't tell, uh, anyone|keep this between just us, I mean us|don't say it out loud to other people|put this in the part of your brain that doesn't talk",
  "keep it secwet|don't teww anyone|just between us, awight|don't teww a singwe souw",
  "keep this private|tell no one|let this stay betwixt us|I pray thee, speak of this to none",
  "keep it lowkey|this stays in the chat|don't leak this fr|this lore stays classified",
  "keep it quiet|don't go tellin' folks|keep this under your hat|don't breathe a word of this to a soul",
  "keep it under wraps|tell no soul, mate|let it stay below deck|keep that hatch sealed, not a word to the crew",
  "keep it quiet|dont tell any1|btwn us only|pls dnt share",
  "please keep this private|please do not share this|please keep this confidential|I would appreciate your discretion"
])

add("replies", "you left me on read|you left me on seen|you read my message but didn't reply|you saw my text and didn't respond|you read my text but didn't text back", [
  "you saw my text and went quiet|you opened my shit and didn't hit me back|you read my damn message and I got crickets|you read my shit and ain't say a fuckin word back",
  "you saw my message and didn't answer|you read my text, no reply o|as for my message, you read it and said nothing|see now, you opened my message and not one word came back",
  "you saw my text and went silent, babe|darling, I got a read receipt instead of a reply|you opened my message and gave me absolutely nothing|diva, the only thing I got back from you was a read receipt",
  "you read it and then, uh, nothing|wait, you saw my text but didn't answer|you did the reading part, just not the replying part|okay so you opened my message and the next part where you text back didn't happen",
  "you wead my text and didn't answer|you saw my message but didn't wepwy|you opened my text and didn't text back|you wead my message and I got zewo wowds back",
  "thou hast read my note without answering|thou sawest my message yet sent no reply|my words reached thine eyes, yet thou gavest no answer|thou didst read my letter and send no word in return",
  "you saw my msg and went silent|you left me on read fr|you read my text and gave me zero response|the way you opened my text and gave me actual crickets",
  "you saw my text but didn't answer|you read my message and didn't say a thing|you read my text and I ain't heard a peep back|you saw my message and didn't send back so much as a howdy",
  "ye read me note and said nothing|ye saw me message but sent no reply|ye read me dispatch and sent no word back|ye opened me letter and gave me naught but silence",
  "u saw my txt but didn't reply|u read my msg n said nth|u opened my txt, no reply|u left me on read",
  "you read my message without replying|I haven't received a response since you read my message|you saw my text but didn't respond|you read my message, but I have yet to receive a response"
])

add("replies", "i'm not ignoring you|i am not ignoring you", [
  "I ain't dodgin you|I ain't givin you the cold shoulder|I ain't blowin you off, for real|I ain't fuckin ignoring you",
  "I'm not ignoring you o|it's not that I'm ignoring you|please, I'm not shutting you out|make no mistake, I am not ignoring you at all",
  "I'm not brushing you off, babe|darling, you're not getting the cold shoulder from me|I promise I'm not giving you the silent treatment|sweetheart, I am absolutely not icing you out",
  "I'm not, um, ignoring you|wait, no, I'm not tuning you out|ignoring you is not what I'm doing here|I know how this sounds but the ignoring thing isn't happening",
  "I'm not ignowing you|I'm not bwushing you off|I'm weawwy not ignowing you|I'm not giving you da siwent tweatment",
  "I am not ignoring thee|I do not disregard thee|I turn not away from thee|I assure thee, I heed thy words",
  "not ignoring you btw|I'm not blanking you fr|I'm literally not ignoring u|just so we're clear I'm NOT icing you out",
  "I ain't ignorin' you|I'm not givin' you the cold shoulder|I sure ain't brushin' you off|I ain't turnin' a deaf ear to you, honest",
  "I'm not ignoring ye|I ain't brushing ye aside|I be paying heed to ye|on me honor, I ain't turning a deaf ear to ye",
  "not ignoring u|im not tuning u out|not blanking u btw|im NOT ignoring u fr",
  "I'm not disregarding you|I'm not dismissing what you're saying|please know that I'm not disregarding you|I want to be clear that I'm not ignoring you"
])

add("replies", "count me in|you can count me in|i'm in for that|i want to take part|sign me up for that", [
  "I'm down for that|put me down, I'm in|hell yeah, I'm with that shit|fuck yeah, put my ass on that list",
  "include me too|I'm joining in o|me too, I'm part of this one|as for me, I am in, no two ways about it",
  "I'm in, babe|put my name down, gorgeous|darling, consider me officially in|add me to the list in glitter, I'm in",
  "I'm in, uh, yeah|wait, include me too|that's a yes from me, in case I wasn't clear|put me on the list, the one for people doing it",
  "count me in too|I'm in fow dat|put my name on da wist|I weawwy wanna be pawt of dat",
  "include me as well|I shall join in|reckon me among the willing|pray add my name to the roll",
  "I'm down fr|I'm so in|say less, I'm in|locked in, put me on the roster",
  "I'm in on that|reckon you can put me down|you bet I'm in|go on and pencil me in, I'm all for it",
  "sign me on|aye, I'm aboard|add me to the crew|aye aye, put me name on the muster roll",
  "im in|include me pls|put me down|im down 4 that",
  "please include me|I would like to participate|you can add me to the list|I confirm that I'll take part"
])

add("replies", "count me out|you can count me out|i'm sitting this one out|i'll sit this one out|i am sitting this one out", [
  "I'm good on that|nah, leave me outta that|I ain't in on that shit|hell nah, leave my ass out of it",
  "I'm not joining this time|leave me out of this one o|as for me, I'll pass on this one|this one, please don't include me at all",
  "I'll pass, babe|darling, I'm sitting this one out|a gracious little no from me, gorgeous|diva, take my name right off that guest list",
  "I'm out, um, this time|wait, no, I'm not joining|I mean I'm out, like, not joining|put me on the, uh, no list, I'm out",
  "weave me out|I'm passing on dis one|I won't be taking pawt|pwease don't put my name on da wist",
  "I shall not join|leave me out of this matter|I shall take no part in it|pray reckon me not among the company",
  "I'm out on this one|gonna pass on that fr|respectfully I'm sitting this one out|that's a hard pass from me",
  "I'll sit this one out|I reckon I'll pass|y'all go ahead without me|go on and leave me outta this one",
  "I'll pass, mate|I won't be joining ye|leave me off the crew list|nay, keep me name off that muster roll",
  "im out|ill pass|leave me out pls|not joining this 1",
  "please exclude me|I won't be taking part|I'll decline this time|please leave me off the list for this one"
])

add("actions", "get food|grab food|get something to eat|grab something to eat|eat something|grab a bite|grab some food", ["grab some grub", "find something to eat", "grab a little bite", "do the food thing", "gwab a bite", "take a meal", "secure food", "grab some grub", "get some grub", "grab food", "get something to eat"])
add("actions", "get drinks|grab drinks|go for drinks|go out for drinks|grab a drink|get a drink", ["link for drinks", "get a drink together", "do drinks", "get the drink things", "gwab dwinks", "take refreshment together", "do a drinks run", "grab a round", "raise a glass", "grab drinks", "meet for drinks"])
add("actions", "go out", ["hit the town", "step out", "make an appearance", "go out, like outside", "go out", "venture out", "touch grass", "paint the town", "go ashore", "go out", "go out"])
add("actions", "go to the bar|hit the bar", ["hit the damn bar", "go to the bar", "make a grand entrance at the bar", "go to the place with the drinks, the bar", "hit da baw", "visit the tavern", "hit the bar", "head down to the bar", "make for the tavern", "hit the bar", "go to the bar"])
add("actions", "go to the club|hit the club", ["hit da club", "go clubbing", "hit the club in style", "go to the loud place, the club", "hit da cwub", "visit the club", "hit the club", "head on down to the club", "make for the club", "hit da club", "go to the club"])
add("actions", "come over|come by|stop by|swing by", ["slide thru", "come round", "pop over", "come over, like in person", "come ovew", "come by for a visit", "pull up", "swing on by", "come aboard", "come thru", "come over"])
add("actions", "go home|head home", ["head back to the crib", "head back home", "make a graceful exit home", "go to the place called home", "go home", "return home", "head home", "head on home", "set sail for home", "go home", "return home"])
add("actions", "leave|head out|get going", ["dip out", "make a move", "make an exit", "go away from here", "weave", "depart", "dip", "head on out", "weigh anchor", "dip", "leave"])
add("actions", "meet up|get together|meet", ["link up", "meet up", "have a little rendezvous", "meet in the same place", "meet up", "meet together", "link", "get together", "rendezvous", "link up", "meet"])
add("actions", "go shopping|shop", ["hit the stores", "go shopping", "indulge in retail therapy", "go buy stuff", "go shoppin", "visit the shops", "go on a shopping run", "run to the stores", "visit the market", "go shop", "go shopping"])
add("actions", "go for a drive|take a drive", names.map(() => "go for a drive"))
add("actions", "go for a walk|take a walk", names.map(() => "go for a walk"))
add("actions", "get coffee|grab coffee|get some coffee", ["grab some caffeine", "take coffee", "do a coffee run", "get the bean water", "gwab coffee", "take coffee", "do a coffee run", "grab a cup of joe", "get a mug of coffee", "get coffee", "get coffee"])
add("actions", "get lunch|grab lunch|eat lunch", names.map(() => "get lunch"))
add("actions", "get dinner|grab dinner|eat dinner", names.map(() => "get dinner"))
add("actions", "get breakfast|grab breakfast|eat breakfast", names.map(() => "get breakfast"))
add("actions", "take a nap|nap", ["crash for a bit", "rest small", "get some beauty sleep", "sleep for a little bit", "take a nap", "rest awhile", "do a mini reboot", "catch a little shut-eye", "snooze in the hammock", "nap", "take a short rest"])
add("actions", "go to sleep|get some sleep|go to bed", ["knock out", "get some sleep", "get some beauty rest", "sleep, like actually sleep", "get some sweep", "retire for the night", "log off and sleep", "hit the hay", "turn in", "go 2 bed", "get some sleep"])
add("actions", "go to work|head to work", ["hit the job", "head to work", "make an entrance at work", "go do the job thing", "go to wowk", "go to work", "clock in", "head on to work", "report for duty", "go 2 work", "head to work"])
add("actions", "go to the gym|hit the gym", ["hit the gym", "go to the gym", "make a gym appearance", "go to the weight place", "hit da gym", "go to the gym", "hit the gym", "head on to the gym", "head for the gym", "hit gym", "go to the gym"])
add("actions", "work out|exercise", names.map(() => "work out"))
add("actions", "go to the store|run to the store", names.map(() => "go to the store"))
add("actions", "watch a movie|watch a film", names.map(() => "watch a movie"))
add("actions", "go to the movies|see a movie", names.map(() => "go to the movies"))
add("actions", "get drunk|get wasted", ["get fucked up", "get drunk", "get absolutely sloshed", "get wobbly drunk", "get dwunk", "get quite tipsy", "get absolutely faded", "get lit up like a Christmas tree", "get three sheets to the wind", "get wasted", "get drunk"])
add("actions", "drink", names.map(() => "drink"))
add("actions", "party|go party", ["turn the fuck up", "go and party", "paint the town fabulous", "do the party thing", "pawty", "make merry", "turn up", "raise a little hell", "make merry", "party", "celebrate"])
add("actions", "talk|chat", ["chop it up", "have a chat", "have a little t\u00eate-\u00e0-t\u00eate", "do the talking thing", "tawk", "converse", "yap", "have a good ol' talk", "have a parley", "chat", "talk"])
add("actions", "call me|give me a call|phone me", ["hit my line", "give me a ring", "give me a ring", "ring my phone", "caww me", "give me a call", "ring me", "give me a holler by phone", "hail me by phone", "call me", "call me"])
add("actions", "call me back|return my call", ["hit my line back", "return my call", "ring me back", "do the call back thing", "caww me back", "return my call", "ring me back", "give me a call back", "return me call", "call me bk", "return my call"])
add("actions", "call you|give you a call|phone you", ["hit yo line", "give you a ring", "give you a little ring", "ring your phone", "caww you", "give thee a call", "ring u", "give you a buzz", "hail ye by phone", "call u", "call you"])
add("actions", "call you back|return your call", names.map(() => "call you back"))
add("actions", "text me|send me a text|message me", ["shoot me a text", "send me a message", "drop a message in my inbox", "type me a message", "text me", "send me a written message", "shoot me a msg", "send me a little text", "send me a dispatch", "txt me", "send me a text"])
add("actions", "text you|send you a text|message you", ["hit you up by text", "send you a message", "slide into your messages", "send words to your phone", "text you", "send thee a written message", "msg u", "shoot you a text", "send ye a dispatch", "txt u", "send you a text"])
add("actions", "send me the address|text me the address", names.map(() => "send me the address"))
add("actions", "send me your location|share your location with me", ["drop yo pin", "share your location", "drop me that pin", "send the little map dot", "send me youw wocation", "send word of thy whereabouts", "drop ur pin", "send me where you're at", "send me yer coordinates", "send ur loc", "share your location with me"])
add("actions", "send me a picture|send me a pic|send me a photo", ["shoot me a pic", "send me a photo", "send me a little snapshot", "send me the picture thing", "send me a pictuwe", "send me a portrait", "drop a pic", "send me a snapshot", "send me a likeness", "send pic", "send me a photograph"])
add("actions", "let me know", names.map(() => "let me know"))
add("actions", "wait for me|wait up for me", names.map(() => "wait for me"))
add("actions", "help me|help me out", names.map(() => "help me"))
add("actions", "pay me back|repay me", ["run me my money", "return my money", "settle up with me", "give my money back to me", "pay me back", "repay thy debt to me", "send my money back", "square up with me", "return me coin", "pay me bk", "repay me"])
add("actions", "pay you back|repay you", ["run you yo money", "return your money", "settle up with you", "give your money back to you", "pay you back", "repay my debt to thee", "send ur money back", "square up with you", "return yer coin", "pay u bk", "repay you"])
add("actions", "get gas|stop for gas", names.map(() => "get gas"))
add("actions", "give me a ride", names.map(() => "give me a ride"))
add("actions", "take me home|drive me home", names.map(() => "take me home"))
add("actions", "clean up|tidy up", names.map(() => "clean up"))
add("actions", "get ready", names.map(() => "get ready"))
add("actions", "relax|chill out", ["kick back", "rest a bit", "unwind in style", "do a whole lot of nothing", "wewax", "rest awhile", "chill", "take it easy", "rest on deck", "chill", "relax"])
add("actions", "see you", names.map(() => "see you"))
add("actions", "see me", names.map(() => "see me"))
add("actions", "play games", names.map(() => "play games"))
add("actions", "go fishing|fish", names.map(() => "go fishing"))
add("actions", "play golf|golf", names.map(() => "play golf"))
add("actions", "play softball", names.map(() => "play softball"))
add("actions", "watch the game", names.map(() => "watch the game"))
add("actions", "go to the game", names.map(() => "go to the game"))
add("actions", "go bowling", names.map(() => "go bowling"))
add("actions", "go swimming", names.map(() => "go swimming"))
add("actions", "go camping", names.map(() => "go camping"))
add("actions", "go downtown|head downtown", names.map(() => "go downtown"))
add("actions", "go dancing", names.map(() => "go dancing"))
add("actions", "go on a date", names.map(() => "go on a date"))
add("actions", "go on a trip|take a trip", names.map(() => "go on a trip"))
add("actions", "get pizza|grab pizza", names.map(() => "get pizza"))
add("actions", "get tacos|grab tacos", names.map(() => "get tacos"))
add("actions", "get ice cream|grab ice cream", names.map(() => "get ice cream"))
add("actions", "get groceries|buy groceries", names.map(() => "get groceries"))
add("actions", "cook dinner|make dinner", names.map(() => "cook dinner"))
add("actions", "take a shower|shower", names.map(() => "take a shower"))
add("actions", "do laundry|do the laundry", names.map(() => "do laundry"))
add("actions", "clean the house", names.map(() => "clean the house"))
add("actions", "finish work", names.map(() => "finish work"))
add("actions", "work late|stay late at work", names.map(() => "work late"))
add("actions", "get paid", names.map(() => "get paid"))
add("actions", "save money|save some money", names.map(() => "save money"))
add("actions", "make money|make some money", ["get to the bag", "make some money", "secure the bag", "get more of the money stuff", "make some money", "earn some coin", "get that bag", "earn a buck", "earn some doubloons", "make $$", "earn money"])
add("actions", "fix this", names.map(() => "fix this"))
add("actions", "figure this out", names.map(() => "figure this out"))
add("actions", "handle it|take care of it", names.map(() => "handle it"))
add("actions", "talk about it|discuss it", names.map(() => "talk about it"))
add("actions", "talk to you|speak to you", names.map(() => "talk to you"))
add("actions", "talk to me|speak to me", names.map(() => "talk to me"))
add("actions", "come with me|go with me", names.map(() => "come with me"))
add("actions", "come with you|go with you", names.map(() => "come with you"))
add("actions", "stay home|stay in", names.map(() => "stay home"))
add("actions", "stay here", names.map(() => "stay here"))
add("actions", "leave early", names.map(() => "leave early"))
add("actions", "come back", names.map(() => "come back"))
add("actions", "try again|give it another try", names.map(() => "try again"))
add("actions", "do it", names.map(() => "do it"))
add("actions", "make it", names.map(() => "make it"))
add("actions", "reschedule", names.map(() => "reschedule"))
add("actions", "cancel", names.map(() => "cancel"))
add("actions", "apologize|say sorry", names.map(() => "apologize"))
add("actions", "start over", names.map(() => "start over"))
add("actions", "be honest", names.map(() => "be honest"))
add("actions", "calm down", names.map(() => "calm down"))
add("actions", "be there", names.map(() => "be there"))
add("actions", "drive home", names.map(() => "drive home"))
add("actions", "get out of here|leave here", ["get the hell up outta here", "leave this place", "make a dramatic exit", "go somewhere that isn't here", "get outta hewe", "depart this place", "dip outta here", "high-tail it outta here", "set sail from here", "get outta here", "leave here"])

export default banks

const normalize = (line: string) => line.toLowerCase().replace(/['’]/g, '').replace(/\bu\b/g, 'you').replace(/\br\b/g, 'are').replace(/\s+/g, ' ').trim()

function phrases(entries: PhraseBank['frames']) {
  return entries.flatMap(([keys, values]) => keys.map(key => ({ key: normalize(key), source: keys[0], values })))
    .sort((a, b) => b.key.length - a.key.length)
}

export function examples(name: string, message: string, strength: number) {
  const bank = banks[name]
  const actions = phrases(bank.actions)
  const frames = phrases(bank.frames)
  const replies = phrases(bank.replies)
  const pairs = new Map<string, string>()
  const clauses = normalize(message).split(/[.!?;]+\s*/).flatMap(sentence => {
    const whole = sentence.replace(/^(?:hey|hi|hello|yo)[, ]+/, '').replace(/, (?=but |and )/g, ' ')
    if (replies.some(row => row.key === whole)) return [whole]
    return sentence.split(/(?:,+|\b(?:and|but|so|then|because)\b)\s*/)
  })
  for (const clause of clauses) {
    const input = clause.replace(/^(?:hey|hi|hello|yo) +/, '') + ' '
    const reply = replies.find(row => input.trimEnd() === row.key)
    if (reply) pairs.set(reply.source, reply.values[strength - 1])
    const frame = frames.find(row => input.startsWith(row.key + ' '))
    if (frame) {
      const rest = input.slice(frame.key.length + 1)
      const action = actions.find(row => rest.startsWith(row.key + ' '))
      if (action) pairs.set(frame.source + ' ' + action.source, frame.values[strength - 1].replace('$', () => action.values[0]))
    }
    if (pairs.size >= 3) break
  }
  return JSON.stringify([...pairs])
}
