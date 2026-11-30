// Word bank for Flash Sketch - simple, drawable words grouped by category
const WORDS = {
    Animals: ["cat", "dog", "fish", "bird", "snake", "rabbit", "elephant", "giraffe", "lion", "turtle",
        "frog", "spider", "duck", "horse", "pig", "cow", "whale", "monkey", "penguin", "owl",
        "octopus", "snail", "bee", "crab", "camel"],
    Food: ["apple", "banana", "pizza", "burger", "ice cream", "cake", "carrot", "cheese", "egg", "bread",
        "cookie", "donut", "grapes", "watermelon", "cherry", "hot dog", "sandwich", "lemon", "corn", "popcorn"],
    Buildings: ["house", "castle", "tower", "bridge", "church", "tent", "lighthouse", "igloo", "pyramid", "barn",
        "school", "hospital", "windmill", "skyscraper", "stadium"],
    Nature: ["tree", "flower", "sun", "moon", "star", "cloud", "rain", "mountain", "volcano", "river",
        "island", "leaf", "cactus", "rainbow", "snowman", "lightning", "wave", "mushroom", "beach", "fire"],
    Vehicles: ["car", "bus", "bicycle", "train", "plane", "boat", "rocket", "helicopter", "truck", "submarine",
        "tractor", "motorcycle", "skateboard", "ship", "balloon"],
    Objects: ["chair", "table", "lamp", "clock", "key", "phone", "glasses", "umbrella", "hat", "shoe",
        "book", "pencil", "scissors", "cup", "guitar", "ball", "kite", "camera", "bell", "candle",
        "crown", "sword", "ladder", "door", "spoon"]
};

// Return `count` distinct random words (with their categories)
function pickWords(count) {
    const pool = [];
    for (const cat in WORDS) {
        for (const w of WORDS[cat]) pool.push({ word: w, category: cat });
    }
    // Fisher-Yates shuffle
    for (let i = pool.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [pool[i], pool[j]] = [pool[j], pool[i]];
    }
    return pool.slice(0, count);
}

module.exports = { WORDS, pickWords };
