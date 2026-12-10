/**
 * The example company and its people. Every name here is made up; none is a
 * customer, a customer's employee or a candidate from anyone's data.
 */

/** A made-up software company (no exact match found 2026-10-08; re-check USPTO TESS before ship). */
export const DEMO_COMPANY = 'Tallowbrook';

export const RECRUITERS = ['Maya Chen', 'Jordan Ellis', 'Priya Raman', 'Marcus Webb'] as const;
export const HIRING_MANAGERS = ['Sofia Alvarez', 'Daniel Okafor', 'Hannah Kowalski', 'Theo Nakamura', 'Amara Nwosu'] as const;
export const INTERVIEWERS = ['Lucas Moreau', 'Elena Petrova', 'Samir Haddad', 'Grace Liu', 'Mateo Ruiz', 'Nadia Rahman', 'Owen Gallagher', 'Imani Brooks'] as const;

/** The candidates the page shows first. */
export const FEATURED_CANDIDATES = [
  'Kenji Watanabe', 'Leah Goldberg', 'Rafael Costa', 'Aisha Bello', 'Ben Larsen', 'Chloe Dubois', 'Diego Herrera', 'Fatima Idrissi',
  'Gabriel Mensah', 'Ingrid Solberg', 'Jamal Carter', 'Keiko Tanaka', 'Liam Fitzgerald', 'Mei Zhou', 'Nikhil Iyer', 'Olivia Brennan',
  'Pedro Santos', 'Ruth Adeyemi', 'Sara Lindqvist', 'Tomas Novak', 'Uma Krishnan', 'Victor Osei', 'Zoe Whitaker',
] as const;

/** Every staff name, in one list. */
export const STAFF_NAMES: readonly string[] = [...RECRUITERS, ...HIRING_MANAGERS, ...INTERVIEWERS];

/**
 * First names and surnames for every other candidate. No first name or
 * surname appears twice, none is a staff member's, and the featured
 * candidates' are among them (they are handed out first), so the people a
 * screen shows never share a first name or a surname.
 */
export const FIRST_NAMES: readonly string[] = [
  'Kenji', 'Leah', 'Rafael', 'Aisha', 'Ben', 'Chloe', 'Diego', 'Fatima', 'Gabriel', 'Ingrid', 'Jamal', 'Keiko', 'Liam', 'Mei',
  'Nikhil', 'Olivia', 'Pedro', 'Ruth', 'Sara', 'Tomas', 'Uma', 'Victor', 'Zoe',
  'Aaron', 'Abena', 'Adaeze', 'Adrian', 'Ahmed', 'Aiko', 'Alana', 'Alejandro', 'Alexei', 'Alice', 'Amir', 'Ana', 'Anders',
  'Andre', 'Anika', 'Anton', 'Anya', 'Arjun', 'Asha', 'Astrid', 'Ayesha', 'Beatriz', 'Bianca', 'Bilal', 'Blake', 'Bruno',
  'Camila', 'Carlos', 'Caroline', 'Cecilia', 'Chidi', 'Clara', 'Cyrus', 'Dalia', 'Damian', 'Dana', 'Dario', 'Darius',
  'Deepa', 'Delia', 'Dmitri', 'Ebony', 'Eduardo', 'Elif', 'Eliza', 'Emeka', 'Emil', 'Erin', 'Esther', 'Ethan', 'Ewa', 'Farah',
  'Felix', 'Fiona', 'Francesca', 'Gemma', 'Gideon', 'Gloria', 'Hamid', 'Hana', 'Harper', 'Hector', 'Helena', 'Hiro', 'Hugo',
  'Ian', 'Ifeoma', 'Iris', 'Isaac', 'Isabel', 'Ivan', 'Jana', 'Javier', 'Jin', 'Joanna', 'Jonah', 'Julia', 'Kai', 'Karim',
  'Katya', 'Kiara', 'Kofi', 'Laila', 'Lars', 'Leila', 'Lena', 'Leon', 'Lina', 'Lorenzo', 'Lucia', 'Luis', 'Mads', 'Malik',
  'Mara', 'Marco', 'Marisol', 'Mila', 'Milan', 'Mina', 'Miriam', 'Naomi', 'Nina', 'Noah', 'Nora', 'Oliver', 'Omar', 'Oskar',
  'Paloma', 'Petra', 'Quinn', 'Rania', 'Ravi', 'Rebecca', 'Reza', 'Rhea', 'Rosa', 'Ryan', 'Sakura', 'Salma', 'Selin', 'Seth',
  'Simone', 'Sipho', 'Stefan', 'Sunil', 'Tamar', 'Tara', 'Tariq', 'Tessa', 'Thandiwe', 'Tobias', 'Valentina', 'Vikram',
  'Wanjiru', 'Wei', 'Xavier', 'Yara', 'Yusuf', 'Zainab', 'Zara',
];

export const SURNAMES: readonly string[] = [
  'Watanabe', 'Goldberg', 'Costa', 'Bello', 'Larsen', 'Dubois', 'Herrera', 'Idrissi', 'Mensah', 'Solberg', 'Carter', 'Tanaka',
  'Fitzgerald', 'Zhou', 'Iyer', 'Brennan', 'Santos', 'Adeyemi', 'Lindqvist', 'Novak', 'Krishnan', 'Osei', 'Whitaker',
  'Abara', 'Achterberg', 'Agarwal', 'Ahn', 'Albrecht', 'Almeida', 'Andersen', 'Arslan', 'Asante', 'Bakker', 'Banerjee', 'Barros',
  'Becker', 'Bergman', 'Bergstrom', 'Bianchi', 'Bose', 'Calloway', 'Castillo', 'Castro', 'Chaudhry', 'Cohen', 'Dahl', 'Dang',
  'Delgado', 'Demir', 'Desai', 'Dlamini', 'Duarte', 'Eriksen', 'Esposito', 'Eze', 'Farouk', 'Ferreira', 'Fischer', 'Fontaine',
  'Gill', 'Greco', 'Gupta', 'Haas', 'Halvorsen', 'Hartley', 'Hoffman', 'Holm', 'Hussain', 'Ibrahim', 'Ito', 'Ivanova', 'Jansen',
  'Jensen', 'Joshi', 'Kaplan', 'Karimi', 'Keller', 'Khan', 'Kim', 'Klein', 'Koh', 'Kovacs', 'Kuznetsova', 'Lambert', 'Lopes',
  'Lowe', 'Lund', 'Madsen', 'Mahlangu', 'Marchetti', 'Mayer', 'Mendes', 'Meyer', 'Mishra', 'Molina', 'Morales', 'Murphy',
  'Nagy', 'Nair', 'Navarro', 'Ndlovu', 'Nielsen', 'Nkemelu', 'Nunez', 'Obi', 'Oduya', 'Ogunleye', 'Okeke', 'Oliveira', 'Olsen',
  'Ortiz', 'Ozturk', 'Pak', 'Park', 'Patel', 'Pereira', 'Petersen', 'Pham', 'Popescu', 'Price', 'Quintero', 'Rao', 'Rasmussen',
  'Reyes', 'Ricci', 'Rossi', 'Sahin', 'Sato', 'Schmidt', 'Sen', 'Serrano', 'Shah', 'Silva', 'Singh', 'Sokolova', 'Song',
  'Sterling', 'Suzuki', 'Takahashi', 'Toth', 'Tran', 'Ueda', 'Ulrich', 'Valdez', 'Vance', 'Varga', 'Vasquez', 'Vogel', 'Voss',
  'Wagner', 'Walsh', 'Ward', 'Weber', 'Wilde', 'Wong', 'Yamamoto', 'Yilmaz', 'Yoon', 'Young', 'Zaman', 'Zhang', 'Zielinski',
];

/**
 * Names for `count` candidates, most visible first. The featured names come
 * first; then every name takes a first name and a surname no earlier name
 * used, so no two of them share either. Past the pools' size (people no
 * screen leads with) the first names and surnames are paired anew along
 * diagonals of the first-by-surname grid: each pass gives every first name
 * a different surname, so the pairs spread over both pools (no surname
 * piles up) and no full name repeats.
 */
export function candidateNames(count: number, shuffle: <T>(items: readonly T[]) => T[]): string[] {
  const out: string[] = FEATURED_CANDIDATES.slice(0, count);
  const usedFirst = new Set(out.map(name => name.split(' ')[0]));
  const usedLast = new Set(out.map(name => name.split(' ').slice(1).join(' ')));
  const first = shuffle(FIRST_NAMES.filter(name => !usedFirst.has(name)));
  const last = shuffle(SURNAMES.filter(name => !usedLast.has(name)));
  while (out.length < count && first.length && last.length) out.push(`${first.shift()} ${last.shift()}`);
  if (out.length < count) {
    const taken = new Set(out);
    const firsts = shuffle(FIRST_NAMES);
    const lasts = shuffle(SURNAMES);
    // Pass d pairs first name r with surname r + d, so a pass uses every surname about once.
    for (let d = 0; out.length < count && d < lasts.length; d++) {
      for (let r = 0; out.length < count && r < firsts.length; r++) {
        const name = `${firsts[r]} ${lasts[(r + d) % lasts.length]}`;
        if (!taken.has(name)) { taken.add(name); out.push(name); }
      }
    }
  }
  return out;
}
