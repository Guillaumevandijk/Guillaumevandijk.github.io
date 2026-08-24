import { createClient } from 'https://esm.sh/@supabase/supabase-js'

const supabaseUrl = 'https://wnifvpadsttgyxjellmx.supabase.co'
const supabaseKey = 'sb_publishable_0TAlUKDZZkCMjYj4FxAV2w_cG3OjZEC'

export const isLocal =
  location.hostname === 'localhost' ||
  location.hostname === '127.0.0.1'

/** e.g. getTable('weight') → weight_dev locally, weight on GitHub Pages.
 *  Feedback is always the live table so local and production share one inbox. */
export function getTable(baseName) {
  if (baseName === 'feedback') return 'feedback'
  return isLocal ? `${baseName}_dev` : baseName
}

export const supabase = createClient(supabaseUrl, supabaseKey)
