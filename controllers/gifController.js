export async function searchGifs(req, res) {
  const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
  const giphyKey = process.env.GIPHY_API_KEY;
  const tenorKey = process.env.TENOR_API_KEY;

  if (!giphyKey && !tenorKey) {
    return res.status(503).json({
      message: 'GIF service is not configured yet. Add GIPHY_API_KEY or TENOR_API_KEY to server/.env.',
      gifs: [],
    });
  }

  try {
    if (giphyKey) {
      const endpoint = q
        ? `https://api.giphy.com/v1/gifs/search?api_key=${encodeURIComponent(giphyKey)}&q=${encodeURIComponent(q)}&limit=18&rating=pg-13`
        : `https://api.giphy.com/v1/gifs/trending?api_key=${encodeURIComponent(giphyKey)}&limit=18&rating=pg-13`;
      const response = await fetch(endpoint);
      if (!response.ok) throw new Error('Giphy request failed');
      const data = await response.json();
      const gifs = (data.data || []).map((g) => ({
        id: g.id,
        title: g.title || 'GIF',
        url: g.images?.fixed_height?.url || g.images?.original?.url,
        previewUrl: g.images?.fixed_height_small?.url || g.images?.fixed_height?.url,
      })).filter((g) => g.url);
      return res.json({ gifs, provider: 'giphy' });
    }

    const endpoint = q
      ? `https://tenor.googleapis.com/v2/search?key=${encodeURIComponent(tenorKey)}&q=${encodeURIComponent(q)}&limit=18&media_filter=gif,tinygif`
      : `https://tenor.googleapis.com/v2/featured?key=${encodeURIComponent(tenorKey)}&limit=18&media_filter=gif,tinygif`;
    const response = await fetch(endpoint);
    if (!response.ok) throw new Error('Tenor request failed');
    const data = await response.json();
    const gifs = (data.results || []).map((g) => ({
      id: g.id,
      title: g.content_description || 'GIF',
      url: g.media_formats?.gif?.url || g.media_formats?.tinygif?.url,
      previewUrl: g.media_formats?.tinygif?.url || g.media_formats?.gif?.url,
    })).filter((g) => g.url);
    return res.json({ gifs, provider: 'tenor' });
  } catch {
    res.status(502).json({
      message: 'Could not load GIFs right now. Please try again later.',
      gifs: [],
    });
  }
}
