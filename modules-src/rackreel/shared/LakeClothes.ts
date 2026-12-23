/** Clothes cut for the lake country's people (`people/Wardrobe.ts`). Pages that still draw the older hunter don't offer them. */
type Row = readonly [id: string, name: string, price: number, blurb: string]

const TOPS: Row[] = [
  ['jacket-lumber', 'Buffalo plaid shirt', 45, 'Red and black checks, brushed soft.'],
  ['jacket-plaid-green', 'Green plaid shirt', 45, 'Spruce green flannel for cool mornings.'],
  ['jacket-plaid-blue', 'Blue plaid shirt', 45, 'Navy flannel with a white windowpane.'],
  ['jacket-plaid-autumn', 'Autumn plaid shirt', 45, 'Rust and gold flannel, the color of the maples.'],
  ['jacket-plaid-grey', 'Grey plaid shirt', 45, 'Charcoal flannel that goes with everything.'],
  ['jacket-gingham', 'Gingham shirt', 40, 'Small blue checks in crisp cotton.'],
  ['jacket-chambray', 'Chambray work shirt', 45, 'Light blue and tougher than it looks.'],
  ['jacket-worksuede', 'Suede overshirt', 95, 'Soft tan suede with a button front.'],
  ['jacket-henley', 'Rust henley', 30, 'A long-sleeve knit the color of brick.'],
  ['jacket-thermal', 'Cream thermal', 30, 'Waffle knit that traps the heat.'],
  ['jacket-stormlong', 'Slate fleece top', 40, 'Midweight fleece in slate blue.'],
  ['jacket-camolong', 'Timber camo long-sleeve', 45, 'Light bark-pattern camo: deer notice you less in cover.'],
  ['jacket-tee-olive', 'Olive T-shirt', 20, 'A plain olive cotton tee.'],
  ['jacket-tee-rust', 'Rust T-shirt', 20, 'A plain rust cotton tee.'],
  ['jacket-tee-sky', 'Sky blue T-shirt', 20, 'A plain light blue cotton tee.'],
  ['jacket-tee-camo', 'Camo T-shirt', 25, 'Woodland camo for warm days: deer notice you less in cover.'],
  ['jacket-tank-black', 'Black tank top', 20, 'Plain black and sleeveless.'],
  ['jacket-tank-sage', 'Sage tank top', 20, 'Soft green and sleeveless.'],
  ['jacket-polo-navy', 'Navy polo', 35, 'A navy pique polo.'],
  ['jacket-polo-cream', 'Cream polo', 35, 'A cream pique polo.'],
  ['jacket-knit-forest', 'Forest wool sweater', 70, 'Deep green ribbed wool.'],
  ['jacket-knit-burgundy', 'Burgundy wool sweater', 70, 'Dark red ribbed wool.'],
  ['jacket-knit-oat', 'Oatmeal knit sweater', 70, 'Undyed wool in a wide rib.'],
  ['jacket-knit-navy', 'Navy wool sweater', 70, 'A sailor-blue pullover.'],
  ['jacket-timber', 'Timber camo jacket', 130, 'Bark and branch pattern: deer notice you less in cover.'],
  ['jacket-marsh', 'Marsh camo jacket', 130, 'Cattail and reed pattern: deer notice you less in cover.'],
  ['jacket-snow', 'Snow camo jacket', 130, 'White with bare branches for late season.'],
  ['jacket-blazecamo', 'Blaze camo jacket', 140, 'Blaze orange broken up with branches.'],
  ['jacket-leather', 'Brown leather jacket', 220, 'Heavy hide with a pale lining.'],
  ['jacket-suede', 'Suede ranch coat', 200, 'Tan suede with a cream collar.'],
  ['jacket-sherpa', 'Sherpa jacket', 120, 'Cream pile, warm as a blanket.'],
  ['jacket-fleece', 'Pine fleece jacket', 90, 'Dark green fleece with chest pockets.'],
  ['jacket-wool', 'Wool cruiser jacket', 160, 'Buffalo plaid wool with four pockets.'],
  ['jacket-tweed', 'Tweed jacket', 180, 'Brown herringbone for supper at the lodge.'],
]
const VESTS: Row[] = [
  ['vest-fleece', 'Fleece vest', 60, 'Moss green fleece.'],
  ['vest-sherpa', 'Sherpa vest', 70, 'Cream pile over any shirt.'],
  ['vest-denim', 'Denim vest', 60, 'Blue denim with chest pockets.'],
  ['vest-leather', 'Leather vest', 110, 'Dark brown hide.'],
  ['vest-timber', 'Timber camo vest', 75, 'Bark-pattern camo with four pockets.'],
]
const HATS: Row[] = [
  ['cap-beanie-blaze', 'Blaze knit cap', 20, 'Ribbed, warm and easy to see.'],
  ['cap-beanie-charcoal', 'Charcoal knit cap', 20, 'A plain ribbed watch cap.'],
  ['cap-beanie-forest', 'Forest knit cap', 20, 'A dark green ribbed watch cap.'],
  ['cap-beanie-camo', 'Camo fleece cap', 25, 'Bark-pattern fleece.'],
  ['cap-felt', 'Brown felt hat', 80, 'Short brim, pinched crown.'],
  ['cap-felt-black', 'Black felt hat', 80, 'Short brim, pinched crown, in black.'],
]
const BOTTOMS: Row[] = [
  ['pants-timber', 'Timber camo pants', 70, 'Bark-pattern field pants.'],
  ['pants-marsh', 'Marsh camo pants', 85, 'Reed-pattern field pants over rubber boots.'],
  ['pants-snow', 'Snow camo pants', 75, 'White branch-pattern field pants.'],
  ['pants-duck', 'Duck canvas work pants', 55, 'Brown canvas that takes years to wear in.'],
  ['pants-cord', 'Corduroy pants', 55, 'Brown wide-wale corduroy.'],
  ['pants-wool', 'Plaid wool pants', 80, 'Green plaid wool, quiet in the brush.'],
  ['pants-tweed', 'Tweed trousers', 85, 'Brown herringbone to match the jacket.'],
  ['pants-blackjeans', 'Black jeans', 50, 'Washed black denim.'],
  ['pants-washed', 'Light-wash jeans', 50, 'Pale, soft denim.'],
  ['pants-overalls', 'Denim overalls', 75, 'Bib overalls over whatever shirt you like.'],
  ['pants-duckbibs', 'Duck canvas bibs', 95, 'Brown canvas bib overalls.'],
  ['pants-camobibs', 'Marsh camo bibs', 110, 'Reed-pattern bibs over rubber boots.'],
  ['pants-leggings', 'Black leggings', 30, 'Stretchy and easy to move in.'],
  ['pants-leggings-camo', 'Camo leggings', 35, 'Bark-pattern leggings.'],
  ['pants-shorts-olive', 'Olive hiking shorts', 35, 'Canvas shorts with boots.'],
  ['pants-shorts-camo', 'Camo shorts', 35, 'Woodland camo for summer.'],
]

const rows = (slot: 'jacket' | 'vest' | 'cap' | 'pants', list: Row[]) => list.map(([id, name, price, blurb]) => ({ id, name, slot, group: 'Clothing' as const, price, blurb, lake: true }))
export const LAKE_CLOTHES = [...rows('jacket', TOPS), ...rows('vest', VESTS), ...rows('cap', HATS), ...rows('pants', BOTTOMS)]

/** Offered free when a character is made, beside the older choices. */
export const LAKE_CHOICES = {
  jacket: ['jacket-lumber', 'jacket-plaid-green', 'jacket-plaid-blue', 'jacket-plaid-autumn', 'jacket-gingham', 'jacket-chambray', 'jacket-henley', 'jacket-thermal', 'jacket-tee-olive', 'jacket-tee-rust', 'jacket-tee-sky', 'jacket-tank-black', 'jacket-tank-sage', 'jacket-polo-cream', 'jacket-knit-forest', 'jacket-knit-oat', 'jacket-fleece'],
  vest: ['vest-fleece', 'vest-denim'],
  cap: ['cap-beanie-charcoal', 'cap-beanie-forest', 'cap-felt'],
  pants: ['pants-duck', 'pants-cord', 'pants-blackjeans', 'pants-washed', 'pants-overalls', 'pants-leggings', 'pants-shorts-olive'],
}

/** Tops that break up the outline. */
export const CAMO_TOPS: ReadonlySet<string> = new Set(['jacket-camo', 'jacket-camolong', 'jacket-tee-camo', 'jacket-timber', 'jacket-marsh'])
