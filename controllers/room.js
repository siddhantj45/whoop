const { loadRoom } = require('../utils/room/load')

exports.getData = async (req, res) => {
  try {
    const data = await loadRoom()
    res.set('Cache-Control', 'no-store')
    res.json(data)
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
}
