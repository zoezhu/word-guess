/** Built-in categories, in the same order shown in the settings menu. */
export const CATEGORIES = Object.freeze(
  [
    {
      id: 'idioms',
      label: '成语',
    },
    {
      id: 'songs',
      label: '歌曲名',
    },
    {
      id: 'places',
      label: '城市 / 地名',
    },
    {
      id: 'people',
      label: '人物名',
    },
    {
      id: 'screen',
      label: '影视剧名',
    },
    {
      id: 'food',
      label: '食物 / 饮品',
    },
    {
      id: 'nature',
      label: '动物 / 植物',
    },
    {
      id: 'brands',
      label: '品牌名',
    },
    {
      id: 'daily',
      label: '日常词语 / 热梗',
    },
  ].map(Object.freeze),
);

/** Difficulty reflects clue reasoning, rather than answer length. */
export const DIFFICULTIES = Object.freeze(
  [
    {
      id: 'easy',
      label: '简单',
    },
    {
      id: 'normal',
      label: '一般',
    },
    {
      id: 'hard',
      label: '难',
    },
  ].map(Object.freeze),
);
