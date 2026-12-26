import Room from '../models/Room.js';

const DEFAULT_ROOMS = [
  {
    name: 'Breakup Badhitulu',
    slug: 'breakup-badhitulu',
    description: 'Late-night vents, heartbreak stories, healing vibes, and real talk with people who get it.',
    category: 'Heartbreak',
    avatar: '💔',
    visibility: 'public',
    isDefault: true,
  },
  {
    name: 'Friendship Zone',
    slug: 'friendship-zone',
    description: 'Meet new friends, share your day, crack jokes, and vibe with chill anonymous folks.',
    category: 'Friendship',
    avatar: '🤝',
    visibility: 'public',
    isDefault: true,
  },
  {
    name: 'Movie Lovers',
    slug: 'movie-lovers',
    description: 'Talk cinema, plot twists, underrated gems, Tollywood, Bollywood, Hollywood, and series.',
    category: 'Movies',
    avatar: '🎬',
    visibility: 'public',
    isDefault: true,
  },
  {
    name: 'Cricket Fans',
    slug: 'cricket-fans',
    description: 'Live match banter, IPL debates, classic moments, and hot takes from every pitch.',
    category: 'Sports',
    avatar: '🏏',
    visibility: 'public',
    isDefault: true,
  },
  {
    name: 'Anime Community',
    slug: 'anime-community',
    description: 'Manga spoilers, top arcs, waifu debates, and recommendations from fellow otaku.',
    category: 'Anime',
    avatar: '⚡',
    visibility: 'public',
    isDefault: true,
  },
  {
    name: 'Music Lovers',
    slug: 'music-lovers',
    description: 'Share playlists, midnight tracks, lyrics that hit hard, and discover new artists.',
    category: 'Music',
    avatar: '🎧',
    visibility: 'public',
    isDefault: true,
  },
  {
    name: 'General Chat',
    slug: 'general-chat',
    description: 'Say hi, ask anything, share random thoughts, and hang out with the Connectly crowd.',
    category: 'General',
    avatar: '💬',
    visibility: 'public',
    isDefault: true,
  },
];

export async function seedDefaultRooms() {
  for (const room of DEFAULT_ROOMS) {
    await Room.updateOne(
      { slug: room.slug },
      { $setOnInsert: room },
      { upsert: true }
    );
  }
}
