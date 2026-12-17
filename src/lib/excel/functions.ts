import { tokenize } from './formula'

export type FunctionInfo = { name: string; args: string; about: string }

const described = `SUM|number1, [number2], …|Adds numbers
SUMIF|range, criteria, [sum_range]|Adds cells that meet one condition
SUMIFS|sum_range, criteria_range1, criteria1, …|Adds cells that meet several conditions
SUMPRODUCT|array1, [array2], …|Multiplies arrays and adds the products
AVERAGE|number1, [number2], …|Average of numbers
AVERAGEIF|range, criteria, [average_range]|Average of cells meeting a condition
AVERAGEIFS|average_range, criteria_range1, criteria1, …|Average with several conditions
COUNT|value1, [value2], …|Counts numbers
COUNTA|value1, [value2], …|Counts non-empty cells
COUNTBLANK|range|Counts empty cells
COUNTIF|range, criteria|Counts cells meeting a condition
COUNTIFS|criteria_range1, criteria1, …|Counts cells meeting several conditions
MAX|number1, [number2], …|Largest value
MIN|number1, [number2], …|Smallest value
MAXIFS|max_range, criteria_range1, criteria1, …|Largest value meeting conditions
MINIFS|min_range, criteria_range1, criteria1, …|Smallest value meeting conditions
IF|logical_test, value_if_true, [value_if_false]|Chooses a value by a test
IFS|test1, value1, [test2, value2], …|First value whose test is TRUE
IFERROR|value, value_if_error|Replaces errors
IFNA|value, value_if_na|Replaces #N/A
SWITCH|expression, value1, result1, …, [default]|Matches a value against a list
AND|logical1, [logical2], …|TRUE if all are TRUE
OR|logical1, [logical2], …|TRUE if any is TRUE
NOT|logical|Reverses TRUE/FALSE
XOR|logical1, [logical2], …|TRUE if an odd number are TRUE
VLOOKUP|lookup_value, table_array, col_index_num, [range_lookup]|Looks down the first column
HLOOKUP|lookup_value, table_array, row_index_num, [range_lookup]|Looks across the first row
XLOOKUP|lookup_value, lookup_array, return_array, [if_not_found], [match_mode], [search_mode]|Finds a value and returns the matching item
XMATCH|lookup_value, lookup_array, [match_mode], [search_mode]|Position of a value
INDEX|array, row_num, [column_num]|Value at a row and column
MATCH|lookup_value, lookup_array, [match_type]|Position of a value
LOOKUP|lookup_value, lookup_vector, [result_vector]|Approximate lookup
CHOOSE|index_num, value1, [value2], …|Picks a value by position
OFFSET|reference, rows, cols, [height], [width]|Shifted reference (volatile)
INDIRECT|ref_text, [a1]|Reference from text (volatile)
ROW|[reference]|Row number
ROWS|array|Number of rows
COLUMN|[reference]|Column number
COLUMNS|array|Number of columns
LET|name1, value1, [name2, value2], …, calculation|Names parts of a formula
LAMBDA|[parameter1], …, calculation|Custom function
FILTER|array, include, [if_empty]|Rows that meet a condition
SORT|array, [sort_index], [sort_order], [by_col]|Sorted array
SORTBY|array, by_array1, [sort_order1], …|Sorted by other arrays
UNIQUE|array, [by_col], [exactly_once]|Distinct values
SEQUENCE|rows, [columns], [start], [step]|List of numbers
TEXTJOIN|delimiter, ignore_empty, text1, …|Joins text with a delimiter
CONCAT|text1, [text2], …|Joins text
CONCATENATE|text1, [text2], …|Joins text
TEXT|value, format_text|Formats a number as text
VALUE|text|Text to number
LEFT|text, [num_chars]|First characters
RIGHT|text, [num_chars]|Last characters
MID|text, start_num, num_chars|Characters from the middle
LEN|text|Number of characters
FIND|find_text, within_text, [start_num]|Position (case-sensitive)
SEARCH|find_text, within_text, [start_num]|Position (not case-sensitive)
SUBSTITUTE|text, old_text, new_text, [instance_num]|Replaces text
REPLACE|old_text, start_num, num_chars, new_text|Replaces characters by position
TRIM|text|Removes extra spaces
UPPER|text|Upper case
LOWER|text|Lower case
PROPER|text|Capitalizes words
EXACT|text1, text2|Same text exactly
TEXTBEFORE|text, delimiter, [instance_num], …|Text before a delimiter
TEXTAFTER|text, delimiter, [instance_num], …|Text after a delimiter
TEXTSPLIT|text, col_delimiter, [row_delimiter], …|Splits text into cells
ROUND|number, num_digits|Rounds
ROUNDUP|number, num_digits|Rounds away from zero
ROUNDDOWN|number, num_digits|Rounds toward zero
INT|number|Rounds down to an integer
MOD|number, divisor|Remainder
ABS|number|Absolute value
SQRT|number|Square root
POWER|number, power|Raises to a power
PRODUCT|number1, [number2], …|Multiplies
CEILING.MATH|number, [significance], [mode]|Rounds up to a multiple
FLOOR.MATH|number, [significance], [mode]|Rounds down to a multiple
MROUND|number, multiple|Rounds to a multiple
RAND||Random number (volatile)
RANDBETWEEN|bottom, top|Random integer (volatile)
TODAY||Today’s date (volatile)
NOW||Current date and time (volatile)
DATE|year, month, day|Builds a date
DATEVALUE|date_text|Text to date
YEAR|serial_number|Year of a date
MONTH|serial_number|Month of a date
DAY|serial_number|Day of a date
WEEKDAY|serial_number, [return_type]|Day of the week
WEEKNUM|serial_number, [return_type]|Week of the year
EOMONTH|start_date, months|Last day of a month
EDATE|start_date, months|Date months away
NETWORKDAYS|start_date, end_date, [holidays]|Working days between dates
WORKDAY|start_date, days, [holidays]|Date after working days
DATEDIF|start_date, end_date, unit|Difference between dates
DAYS|end_date, start_date|Days between dates
HOUR|serial_number|Hour
MINUTE|serial_number|Minute
SECOND|serial_number|Second
TIME|hour, minute, second|Builds a time
ISBLANK|value|Is empty
ISNUMBER|value|Is a number
ISTEXT|value|Is text
ISERROR|value|Is any error
ISNA|value|Is #N/A
ISERR|value|Is an error other than #N/A
ISLOGICAL|value|Is TRUE/FALSE
ISEVEN|number|Is even
ISODD|number|Is odd
ISFORMULA|reference|Has a formula
NA||Returns #N/A
N|value|Value as a number
T|value|Value as text
TRANSPOSE|array|Swaps rows and columns
SUBTOTAL|function_num, ref1, …|Subtotal ignoring other subtotals
AGGREGATE|function_num, options, ref1, …|Subtotal that can skip errors
LARGE|array, k|k-th largest
SMALL|array, k|k-th smallest
RANK.EQ|number, ref, [order]|Rank
MEDIAN|number1, …|Median
MODE.SNGL|number1, …|Most frequent value
STDEV.S|number1, …|Sample standard deviation
STDEV.P|number1, …|Population standard deviation
VAR.S|number1, …|Sample variance
PERCENTILE.INC|array, k|Percentile
QUARTILE.INC|array, quart|Quartile
PMT|rate, nper, pv, [fv], [type]|Loan payment
FV|rate, nper, pmt, [pv], [type]|Future value
PV|rate, nper, pmt, [fv], [type]|Present value
NPV|rate, value1, …|Net present value
IRR|values, [guess]|Internal rate of return
HYPERLINK|link_location, [friendly_name]|Clickable link
VSTACK|array1, [array2], …|Stacks arrays vertically
HSTACK|array1, [array2], …|Stacks arrays side by side
TAKE|array, rows, [columns]|First or last rows
DROP|array, rows, [columns]|Removes rows
CHOOSECOLS|array, col_num1, …|Picks columns
CHOOSEROWS|array, row_num1, …|Picks rows
TOCOL|array, [ignore], [scan_by_column]|Array to one column
TOROW|array, [ignore], [scan_by_column]|Array to one row
BYROW|array, lambda|Applies a LAMBDA to each row
BYCOL|array, lambda|Applies a LAMBDA to each column
MAP|array1, …, lambda|Applies a LAMBDA to each value
REDUCE|initial_value, array, lambda|Reduces an array to one value
SCAN|initial_value, array, lambda|Running results
MAKEARRAY|rows, cols, lambda|Builds an array
GROUPBY|row_fields, values, function, …|Groups and summarizes
PIVOTBY|row_fields, col_fields, values, function, …|Pivots and summarizes
REGEXTEST|text, pattern, [case_sensitivity]|Matches a regular expression
REGEXEXTRACT|text, pattern, [return_mode], …|Extracts by regular expression
REGEXREPLACE|text, pattern, replacement, …|Replaces by regular expression
FORMULATEXT|reference|Formula as text
CELL|info_type, [reference]|Information about a cell (volatile)
INFO|type_text|Information about Excel (volatile)
SHEET|[value]|Sheet number
SHEETS|[reference]|Number of sheets
NUMBERVALUE|text, [decimal_separator], [group_separator]|Text to number in any locale
UNICHAR|number|Character for a code
UNICODE|text|Code of a character
CHAR|number|Character for a code
CODE|text|Code of a character
REPT|text, number_times|Repeats text
CLEAN|text|Removes non-printing characters
FIXED|number, [decimals], [no_commas]|Number as text
DOLLAR|number, [decimals]|Number as currency text
TRUNC|number, [num_digits]|Cuts off decimals
SIGN|number|Sign of a number
EXP|number|e raised to a power
LN|number|Natural logarithm
LOG|number, [base]|Logarithm
LOG10|number|Base-10 logarithm
PI||Pi
GCD|number1, …|Greatest common divisor
LCM|number1, …|Least common multiple
FACT|number|Factorial
COMBIN|number, number_chosen|Combinations
RANDARRAY|[rows], [columns], [min], [max], [integer]|Array of random numbers (volatile)
EXPAND|array, rows, [columns], [pad_with]|Grows an array
WRAPROWS|vector, wrap_count, [pad_with]|Wraps into rows
WRAPCOLS|vector, wrap_count, [pad_with]|Wraps into columns
ISOMITTED|argument|Whether a LAMBDA argument was left out
ARRAYTOTEXT|array, [format]|Array as text
VALUETOTEXT|value, [format]|Value as text
IMAGE|source, [alt_text], [sizing], …|Picture from a web address
PERCENTOF|data_subset, data_all|Share of a total
TRIMRANGE|range, [trim_rows], [trim_cols]|Range without empty edges
ISOWEEKNUM|date|ISO week number
NETWORKDAYS.INTL|start_date, end_date, [weekend], [holidays]|Working days with custom weekends
WORKDAY.INTL|start_date, days, [weekend], [holidays]|Working day with custom weekends
CONVERT|number, from_unit, to_unit|Converts units
ADDRESS|row_num, column_num, [abs_num], [a1], [sheet_text]|Reference as text
AREAS|reference|Number of areas
GETPIVOTDATA|data_field, pivot_table, …|Value from a pivot table`

const otherNames = 'ACCRINT ACCRINTM ACOS ACOSH ACOT ACOTH AMORDEGRC AMORLINC ARABIC ASC ASIN ASINH ATAN ATAN2 ATANH AVEDEV AVERAGEA BAHTTEXT BASE BESSELI BESSELJ BESSELK BESSELY BETA.DIST BETA.INV BETADIST BETAINV BIN2DEC BIN2HEX BIN2OCT BINOM.DIST BINOM.DIST.RANGE BINOM.INV BINOMDIST BITAND BITLSHIFT BITOR BITRSHIFT BITXOR CALL CEILING CEILING.PRECISE CHIDIST CHIINV CHISQ.DIST CHISQ.DIST.RT CHISQ.INV CHISQ.INV.RT CHISQ.TEST CHITEST COMBINA COMPLEX CONFIDENCE CONFIDENCE.NORM CONFIDENCE.T CORREL COS COSH COT COTH COUNTA COUPDAYBS COUPDAYS COUPDAYSNC COUPNCD COUPNUM COUPPCD COVAR COVARIANCE.P COVARIANCE.S CRITBINOM CSC CSCH CUBEKPIMEMBER CUBEMEMBER CUBEMEMBERPROPERTY CUBERANKEDMEMBER CUBESET CUBESETCOUNT CUBEVALUE CUMIPMT CUMPRINC DAVERAGE DAYS360 DB DBCS DCOUNT DCOUNTA DDB DEC2BIN DEC2HEX DEC2OCT DECIMAL DEGREES DELTA DEVSQ DGET DISC DMAX DMIN DOLLARDE DOLLARFR DPRODUCT DSTDEV DSTDEVP DSUM DURATION DVAR DVARP EFFECT ENCODEURL ERF ERF.PRECISE ERFC ERFC.PRECISE ERROR.TYPE EUROCONVERT EVEN EXPON.DIST EXPONDIST F.DIST F.DIST.RT F.INV F.INV.RT F.TEST FACTDOUBLE FALSE FDIST FILTERXML FINV FISHER FISHERINV FLOOR FLOOR.PRECISE FORECAST FORECAST.ETS FORECAST.ETS.CONFINT FORECAST.ETS.SEASONALITY FORECAST.ETS.STAT FORECAST.LINEAR FREQUENCY FTEST FVSCHEDULE GAMMA GAMMA.DIST GAMMA.INV GAMMADIST GAMMAINV GAMMALN GAMMALN.PRECISE GAUSS GEOMEAN GESTEP GROWTH HARMEAN HEX2BIN HEX2DEC HEX2OCT HYPGEOM.DIST HYPGEOMDIST IMABS IMAGINARY IMARGUMENT IMCONJUGATE IMCOS IMCOSH IMCOT IMCSC IMCSCH IMDIV IMEXP IMLN IMLOG10 IMLOG2 IMPOWER IMPRODUCT IMREAL IMSEC IMSECH IMSIN IMSINH IMSQRT IMSUB IMSUM IMTAN INTERCEPT INTRATE IPMT ISPMT ISREF JIS KURT LINEST LOGEST LOGINV LOGNORM.DIST LOGNORM.INV LOGNORMDIST MAXA MDETERM MDURATION MINA MINUTE MINVERSE MIRR MMULT MODE MODE.MULT MULTINOMIAL MUNIT NEGBINOM.DIST NEGBINOMDIST NOMINAL NORM.DIST NORM.INV NORM.S.DIST NORM.S.INV NORMDIST NORMINV NORMSDIST NORMSINV NPER OCT2BIN OCT2DEC OCT2HEX ODD ODDFDAYS ODDFPRICE ODDFYIELD ODDLPRICE ODDLYIELD PDURATION PEARSON PERCENTILE PERCENTILE.EXC PERCENTRANK PERCENTRANK.EXC PERCENTRANK.INC PERMUT PERMUTATIONA PHI PHONETIC POISSON POISSON.DIST PPMT PRICE PRICEDISC PRICEMAT PROB QUARTILE QUARTILE.EXC QUOTIENT RADIANS RANK RANK.AVG RATE RECEIVED REGISTER.ID ROMAN RRI RSQ RTD SEC SECH SERIESSUM SIN SINH SKEW SKEW.P SLN SLOPE SQRTPI STANDARDIZE STDEV STDEVA STDEVP STDEVPA STEYX STOCKHISTORY SUMSQ SUMX2MY2 SUMX2PY2 SUMXMY2 SYD T.DIST T.DIST.2T T.DIST.RT T.INV T.INV.2T T.TEST TAN TANH TBILLEQ TBILLPRICE TBILLYIELD TDIST TIMEVALUE TINV TREND TRIMMEAN TRUE TTEST TYPE VAR VAR.P VARA VARP VARPA VDB WEBSERVICE WEIBULL WEIBULL.DIST XIRR XNPV YEARFRAC YIELD YIELDDISC YIELDMAT Z.TEST ZTEST'

export const FUNCTIONS: FunctionInfo[] = [
  ...described.split('\n').map(line => { const [name, args, about] = line.split('|'); return { name, args, about } }),
]
const describedNames = new Set(FUNCTIONS.map(item => item.name))
for (const name of otherNames.split(' ')) if (!describedNames.has(name) && name !== 'TRUE' && name !== 'FALSE') FUNCTIONS.push({ name, args: '', about: '' })
FUNCTIONS.sort((a, b) => a.name.localeCompare(b.name))
export const FUNCTION_NAMES = new Set(FUNCTIONS.map(item => item.name))

const worksheetPrefixed = new Set(['FILTER', 'SORT'])
const future = new Set(`AGGREGATE ARABIC BASE BETA.DIST BETA.INV BINOM.DIST BINOM.DIST.RANGE BINOM.INV BITAND BITLSHIFT BITOR BITRSHIFT BITXOR CEILING.MATH CEILING.PRECISE CHISQ.DIST CHISQ.DIST.RT CHISQ.INV CHISQ.INV.RT CHISQ.TEST COMBINA CONCAT CONFIDENCE.NORM CONFIDENCE.T COT COTH COVARIANCE.P COVARIANCE.S CSC CSCH DAYS DECIMAL ERF.PRECISE ERFC.PRECISE EXPON.DIST F.DIST F.DIST.RT F.INV F.INV.RT F.TEST FILTERXML FLOOR.MATH FLOOR.PRECISE FORECAST.ETS FORECAST.ETS.CONFINT FORECAST.ETS.SEASONALITY FORECAST.ETS.STAT FORECAST.LINEAR FORMULATEXT GAMMA GAMMA.DIST GAMMA.INV GAMMALN.PRECISE GAUSS HYPGEOM.DIST IFNA IFS IMCOSH IMCOT IMCSC IMCSCH IMSEC IMSECH IMSINH IMTAN ISFORMULA ISOWEEKNUM LOGNORM.DIST LOGNORM.INV MAXIFS MINIFS MODE.MULT MODE.SNGL MUNIT NEGBINOM.DIST NETWORKDAYS.INTL NORM.DIST NORM.INV NORM.S.DIST NORM.S.INV NUMBERVALUE PDURATION PERCENTILE.EXC PERCENTILE.INC PERCENTRANK.EXC PERCENTRANK.INC PERMUTATIONA PHI POISSON.DIST QUARTILE.EXC QUARTILE.INC RANK.AVG RANK.EQ RRI SEC SECH SHEET SHEETS SKEW.P STDEV.P STDEV.S SWITCH T.DIST T.DIST.2T T.DIST.RT T.INV T.INV.2T T.TEST TEXTJOIN UNICHAR UNICODE VAR.P VAR.S WEBSERVICE WEIBULL.DIST WORKDAY.INTL XOR Z.TEST ENCODEURL
XLOOKUP XMATCH LET LAMBDA SEQUENCE RANDARRAY SORTBY UNIQUE FILTER SORT TEXTBEFORE TEXTAFTER TEXTSPLIT VSTACK HSTACK TOCOL TOROW WRAPROWS WRAPCOLS TAKE DROP CHOOSEROWS CHOOSECOLS EXPAND ISOMITTED MAKEARRAY MAP REDUCE SCAN BYROW BYCOL ARRAYTOTEXT VALUETOTEXT IMAGE GROUPBY PIVOTBY PERCENTOF REGEXTEST REGEXEXTRACT REGEXREPLACE TRIMRANGE STOCKHISTORY`.split(/\s+/))
export const SPILLING = new Set(['FILTER', 'SORT', 'SORTBY', 'UNIQUE', 'SEQUENCE', 'RANDARRAY', 'TEXTSPLIT', 'VSTACK', 'HSTACK', 'TOCOL', 'TOROW', 'WRAPROWS', 'WRAPCOLS', 'TAKE', 'DROP', 'CHOOSEROWS', 'CHOOSECOLS', 'EXPAND', 'MAKEARRAY', 'MAP', 'SCAN', 'BYROW', 'BYCOL', 'GROUPBY', 'PIVOTBY', 'TRANSPOSE'])

function lambdaParams(formula: string) {
  const tokens = tokenize(formula).filter(token => token.type !== 'space')
  const params = new Set<string>()
  tokens.forEach((token, index) => {
    if (token.type !== 'func') return
    const name = token.text.toUpperCase().replace(/^_XLFN\./, '')
    if (name !== 'LET' && name !== 'LAMBDA') return
    let depth = 0
    const args: string[][] = [[]]
    for (let at = index + 2; at < tokens.length; at++) {
      const item = tokens[at]
      if (item.text === '(' ) depth++
      if (item.text === ')') { if (depth === 0) break; depth-- }
      if (item.text === ',' && depth === 0) { args.push([]); continue }
      args[args.length - 1].push(item.text)
    }
    const candidates = name === 'LET' ? args.slice(0, -1).filter((_, position) => position % 2 === 0) : args.slice(0, -1)
    for (const arg of candidates) if (arg.length === 1 && /^[A-Za-z_][\w.]*$/.test(arg[0])) params.add(arg[0].replace(/^_xlpm\./i, '').toLowerCase())
  })
  return params
}

/** The formula as Excel writes it in the file: newer functions get `_xlfn.` (and `_xlws.` for FILTER and SORT), LET and LAMBDA names get `_xlpm.`. */
export function toStored(formula: string) {
  const params = lambdaParams(formula)
  return tokenize(formula).map(token => {
    if (token.type === 'func') {
      const bare = token.text.replace(/^_xlfn\.(_xlws\.)?/i, '')
      const upper = bare.toUpperCase()
      if (!future.has(upper)) return token.text
      return worksheetPrefixed.has(upper) ? `_xlfn._xlws.${bare}` : `_xlfn.${bare}`
    }
    if (token.type === 'name' && params.has(token.text.replace(/^_xlpm\./i, '').toLowerCase())) return `_xlpm.${token.text.replace(/^_xlpm\./i, '')}`
    return token.text
  }).join('')
}

/** The formula as Excel shows it: internal prefixes removed. */
export function toDisplay(formula: string) {
  if (!formula.includes('_xl')) return formula
  return tokenize(formula).map(token => token.type === 'func' || token.type === 'name' ? token.text.replace(/^_xlfn\.(_xlws\.)?/i, '').replace(/^_xlpm\./i, '').replace(/^_xll\./i, '') : token.text).join('')
}

export function spills(formula: string) {
  return tokenize(formula).some(token => token.type === 'func' && SPILLING.has(token.text.toUpperCase().replace(/^_XLFN\.(_XLWS\.)?/, '')))
}
