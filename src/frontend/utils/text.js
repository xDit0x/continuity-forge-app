/**
 * "1 issue", "3 issues", "1 person", "2 people".
 *
 * @param {number} count How many.
 * @param {string} word Singular form.
 * @param {string} [many] Plural form, when it is not just word + "s".
 * @returns {string}
 */
export const plural = (count, word, many = `${word}s`) =>
  `${count} ${count === 1 ? word : many}`;
