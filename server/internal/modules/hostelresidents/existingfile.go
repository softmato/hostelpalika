package hostelresidents

import (
	"bytes"
	"encoding/csv"
	"errors"
	"fmt"
	"io"
	"math"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"time"
	"unicode"

	"github.com/xuri/excelize/v2"

	"github.com/softmato/hostelpalika/server/internal/modules/residents"
	"github.com/softmato/hostelpalika/server/internal/platform/bs"
	"github.com/softmato/hostelpalika/server/internal/platform/ordered"
	"github.com/softmato/hostelpalika/server/internal/platform/sheets"
)

// Cell readers: existing-residents-cells.ts.

const devanagariDigits = "०१२३४५६७८९"

func westernDigits(text string) string {
	return strings.Map(func(r rune) rune {
		if i := strings.IndexRune(devanagariDigits, r); i >= 0 {
			return rune('0' + i/len("०"))
		}
		return r
	}, text)
}

var (
	rupeeNoise = regexp.MustCompile(`(?i)rs\.?|npr|रु\.?|रू\.?|,|\s`)
	decimalRe  = regexp.MustCompile(`^\d+(\.\d+)?$`)
)

// readRupees: ok=false is "could not read" (undefined); nil is blank.
func readRupees(text string) (v *int64, ok bool) {
	cleaned := strings.TrimSpace(rupeeNoise.ReplaceAllString(westernDigits(text), ""))
	if cleaned == "" {
		return nil, true
	}
	if !decimalRe.MatchString(cleaned) {
		return nil, false
	}
	f, _ := strconv.ParseFloat(cleaned, 64)
	if f > maxRowRupees {
		return nil, false // a date or a phone number in a money column, not an amount
	}
	n := int64(math.Floor(f + 0.5))
	return &n, true
}

var monthSpellings = [][]string{
	{"baisakh", "baishakh", "baisakha", "baishak", "vaisakh", "वैशाख", "बैशाख", "बैसाख"},
	{"jestha", "jeth", "jeshtha", "jyestha", "जेठ", "जेष्ठ", "ज्येष्ठ"},
	{"asar", "asadh", "ashadh", "ashar", "asad", "असार", "आषाढ", "आषाढ़"},
	{"shrawan", "saun", "sawan", "srawan", "shravan", "sharwan", "साउन", "श्रावण"},
	{"bhadra", "bhadau", "bhado", "भदौ", "भाद्र"},
	{"aswin", "asoj", "ashwin", "asoj", "ashoj", "असोज", "आश्विन"},
	{"kartik", "kattik", "kartika", "कात्तिक", "कार्तिक"},
	{"mangsir", "mangshir", "marga", "mansir", "मंसिर", "मङ्सिर", "मार्ग"},
	{"poush", "push", "paush", "pus", "पुस", "पौष", "पुष"},
	{"magh", "माघ"},
	{"falgun", "fagun", "phalgun", "phagun", "फागुन", "फाल्गुन"},
	{"chaitra", "chait", "chaita", "चैत", "चैत्र"},
}

func monthFromWord(word string) int {
	key := strings.Map(func(r rune) rune {
		if (r >= 'a' && r <= 'z') || (r >= 'A' && r <= 'Z') || (r >= 'ऀ' && r <= 'ॿ') {
			return unicode.ToLower(r)
		}
		return -1
	}, word)
	if key == "" {
		return 0
	}
	for i, spellings := range monthSpellings {
		for _, s := range spellings {
			if s == key {
				return i + 1
			}
		}
	}
	return 0
}

func fullYear(text string) int {
	v, err := strconv.Atoi(text)
	if err != nil {
		return 0
	}
	if len(text) == 2 {
		v += 2000
	}
	if v >= 2070 && v <= 2090 {
		return v
	}
	return 0
}

var (
	numericMonth = regexp.MustCompile(`^(\d{4})\s*[-/.]\s*(\d{1,2})(?:\s*[-/.]\s*\d{1,2})?$`)
	splitWords   = regexp.MustCompile(`[\s,\-/]+`)
	allDigits    = regexp.MustCompile(`^\d+$`)
	joinedRe     = regexp.MustCompile(`^(\d{4})\s*[-/.]\s*(\d{1,2})\s*[-/.]\s*(\d{1,2})`)
)

// readBsMonth: "" with ok is blank; ok=false is unreadable.
func readBsMonth(text string) (string, bool) {
	cleaned := strings.TrimSpace(westernDigits(text))
	if cleaned == "" {
		return "", true
	}
	if m := numericMonth.FindStringSubmatch(cleaned); m != nil {
		y, mo := fullYear(m[1]), 0
		mo, _ = strconv.Atoi(m[2])
		if y != 0 && mo >= 1 && mo <= 12 {
			return bs.FormatPeriodKey(y, mo), true
		}
		return "", false
	}
	var parts []string
	for _, p := range splitWords.Split(cleaned, -1) {
		if p != "" {
			parts = append(parts, p)
		}
	}
	if len(parts) != 2 {
		return "", false
	}
	month := monthFromWord(parts[0])
	if month == 0 {
		month = monthFromWord(parts[1])
	}
	year := 0
	if allDigits.MatchString(parts[0]) {
		year = fullYear(parts[0])
	} else {
		year = fullYear(parts[1])
	}
	if month != 0 && year != 0 {
		return bs.FormatPeriodKey(year, month), true
	}
	return "", false
}

var monthsDueRe = regexp.MustCompile(`^\d{1,2}$`)
var trailingZeros = regexp.MustCompile(`\.0+$`)

// readMonthsDue: nil blank, ok=false unreadable.
func readMonthsDue(text string) (*int, bool) {
	cleaned := trailingZeros.ReplaceAllString(strings.TrimSpace(westernDigits(text)), "")
	if cleaned == "" {
		return nil, true
	}
	if !monthsDueRe.MatchString(cleaned) {
		return nil, false
	}
	n, _ := strconv.Atoi(cleaned)
	return &n, true
}

// readJoinedDate: nil blank, ok=false unreadable.
func readJoinedDate(text string) (*time.Time, bool) {
	cleaned := strings.TrimSpace(westernDigits(text))
	if cleaned == "" {
		return nil, true
	}
	m := joinedRe.FindStringSubmatch(cleaned)
	if m == nil {
		return nil, false
	}
	year, _ := strconv.Atoi(m[1])
	month, _ := strconv.Atoi(m[2])
	day, _ := strconv.Atoi(m[3])
	if month < 1 || month > 12 || day < 1 || day > 32 {
		return nil, false
	}
	switch {
	case year >= 2060 && year <= 2090:
		t, err := bs.FromBs(bs.Date{Day: day, Month: month, Year: year})
		if err != nil {
			return nil, false
		}
		return &t, true
	case year >= 2000 && year <= 2040:
		t := time.Date(year, time.Month(month), day, 0, 0, 0, 0, time.UTC)
		if int(t.Month()) != month {
			return nil, false
		}
		return &t, true
	}
	return nil, false
}

// defaultJoinedDate is the 1st of the earlier of the month paid till and this month.
func defaultJoinedDate(paidTill, current string) time.Time {
	p := current
	if paidTill < current {
		p = paidTill
	}
	y, m, _ := bs.PeriodParts(p)
	t, _ := bs.FromBs(bs.Date{Day: 1, Month: m, Year: y})
	return t
}

func readPhone(text string) string {
	cleaned := trailingZeros.ReplaceAllString(strings.TrimSpace(westernDigits(text)), "")
	plus := ""
	if strings.HasPrefix(cleaned, "+") {
		plus = "+"
	}
	return plus + strings.Map(func(r rune) rune {
		if r >= '0' && r <= '9' {
			return r
		}
		return -1
	}, cleaned)
}

// File reading and the blank template: existing-residents-file.ts.

type fileRow struct {
	AdmissionDue int64
	DepositDue   int64
	DepositPaid  int64
	Email        string
	FullName     string
	JoinedDate   *time.Time
	OldDues      int64
	PaidTill     string
	Phone        string
	RoomNumber   string
	RoomType     string

	Details      ordered.Map // nil when the file has none of the form
	ResidentType string
}

type fileColumn struct{ key, label string }

var existingColumns = []fileColumn{
	{"fullName", "Full name *"}, {"phone", "Phone *"}, {"roomType", "Room type *"}, {"monthlyRent", "Monthly rent (Rs)"}, {"depositPaid", "Deposit paid (Rs)"},
	{"depositDue", "Deposit due (Rs)"}, {"admissionDue", "Admission fee due (Rs)"}, {"monthsDue", "Months due *"}, {"oldDues", "Old dues (Rs)"}, {"joinedDate", "Joined date"}, {"email", "Email"},
}

var roomNumberColumn = fileColumn{"roomNumber", "Room no. *"}

// formColumns is FORM_COLUMNS: the admission form, after the list's own columns.
var formColumns = []fileColumn{
	{"dateOfBirth", "Date of birth"}, {"gender", "Gender"}, {"residentType", "They are a"},
	{"fatherName", "Father's name"}, {"fatherPhone", "Father's phone"}, {"fatherOccupation", "Father's work"},
	{"motherName", "Mother's name"}, {"motherPhone", "Mother's phone"}, {"motherOccupation", "Mother's work"},
	{"spouseName", "Spouse name"}, {"spousePhone", "Spouse phone"}, {"spouseOccupation", "Spouse work"},
	{"localName", "Local guardian"}, {"localRelation", "Local guardian relation"}, {"localPhone", "Local guardian phone"}, {"localOccupation", "Local guardian work"}, {"localAddress", "Local guardian address"},
	{"district", "District"}, {"municipality", "Municipality"}, {"wardNo", "Ward no."}, {"tole", "Tole"},
	{"citizenshipNo", "ID number"}, {"citizenshipIssuedOn", "ID issue date"}, {"citizenshipIssuedAt", "ID issue place"},
	{"institution", "College"}, {"levelOfStudy", "Level of study"}, {"classTime", "Class time"}, {"stayDuration", "How long in the hostel"},
	{"bloodGroup", "Blood group"}, {"food", "Food"}, {"medicalNotes", "Any disease"},
}

var extraColumns = append([]fileColumn{{"paidTill", "Rent paid till"}, roomNumberColumn}, formColumns...)

// headerAliases is HEADER_ALIASES: other ways people write a header, letters only.
var headerAliases = map[string][]string{
	"bloodGroup":          {"blood"},
	"citizenshipIssuedAt": {"idissuedat", "citizenshipissueplace", "issueplace"},
	"citizenshipIssuedOn": {"citizenshipissuedate", "issuedate"},
	"citizenshipNo":       {"idno", "citizenshipno", "citizenshipnumber", "nidnumber", "nidno"},
	"dateOfBirth":         {"dob", "birthdate", "birthday"},
	"admissionDue":        {"admissionfee", "admission", "admissionfeedue"},
	"depositDue":          {"depositdue", "depositnotpaid", "depositowed"},
	"depositPaid":         {"deposit", "securitydeposit", "depositamount"},
	"email":               {"emailaddress", "mail"},
	"fatherName":          {"father", "fathername"},
	"fatherOccupation":    {"fatherwork", "fathersoccupation", "fatheroccupation"},
	"fatherPhone":         {"fatherphone", "fathersnumber", "fathersmobile"},
	"food":                {"diet", "foodpreference"},
	"fullName":            {"name", "residentname", "studentname"},
	"gender":              {"sex"},
	"institution":         {"school", "institution", "collegename"},
	"joinedDate":          {"joined", "joiningdate", "joindate", "moveindate", "admissiondate"},
	"levelOfStudy":        {"level", "course"},
	"localAddress":        {"guardianaddress"},
	"localName":           {"guardian", "guardianname", "localguardianname"},
	"localPhone":          {"guardianphone", "guardiannumber"},
	"localRelation":       {"relation", "guardianrelation"},
	"medicalNotes":        {"disease", "medicalnotes", "healthproblem"},
	"monthlyRent":         {"rent", "monthlyfee", "fee", "rentamount"},
	"monthsDue":           {"monthdue", "monthsnotpaid", "unpaidmonths", "duemonths", "monthsunpaid"},
	"motherName":          {"mother", "mothername"},
	"motherOccupation":    {"motherwork", "mothersoccupation", "motheroccupation"},
	"motherPhone":         {"motherphone", "mothersnumber", "mothersmobile"},
	"municipality":        {"city"},
	"oldDues":             {"dues", "due", "dueamount", "remaining", "baki"},
	"paidTill":            {"paidtill", "paiduntil", "rentpaidupto", "paidupto", "paidtillmonth"},
	"phone":               {"phonenumber", "mobile", "mobilenumber", "contact", "contactnumber"},
	"residentType":        {"occupation"},
	"roomNumber":          {"roomnumber", "roomnum", "roomnos"},
	"roomType":            {"room", "roomcategory"},
	"spouseName":          {"spouse"},
	"tole":                {"address", "permanentaddress", "street"},
	"wardNo":              {"ward", "wardnumber"},
}

const (
	maxFileRows  = 500
	maxFileBytes = 2 * 1024 * 1024
)

var (
	parenRe   = regexp.MustCompile(`\(.*?\)`)
	notLetter = regexp.MustCompile(`[^a-z]`)
)

func headerKey(text string) string {
	return notLetter.ReplaceAllString(parenRe.ReplaceAllString(strings.ToLower(text), ""), "")
}

func columnFor(header string) string {
	key := headerKey(header)
	if key == "" {
		return ""
	}
	for _, c := range append(append([]fileColumn{}, existingColumns...), extraColumns...) {
		if headerKey(c.label) == key || slices.Contains(headerAliases[c.key], key) {
			return c.key
		}
	}
	return ""
}

// headerColumns maps column index to key; a key is taken once.
func headerColumns(row []string) map[int]string {
	out := map[int]string{}
	taken := map[string]bool{}
	for i, cell := range row {
		if k := columnFor(cell); k != "" && !taken[k] {
			out[i], taken[k] = k, true
		}
	}
	return out
}

func fileErr(msg string) error { return rerr(msg, "EXISTING_RESIDENTS_FILE_UNREADABLE", 422) }

func gridFromBytes(b []byte) ([][]string, error) {
	var grids [][][]string
	if shs, err := sheets.Read(b, 0); err == nil {
		for _, s := range shs {
			grids = append(grids, s.Rows)
		}
	} else if !errors.Is(err, sheets.ErrUnreadable) || bytes.HasPrefix(b, []byte("PK")) || bytes.HasPrefix(b, []byte("\xd0\xcf\x11\xe0")) {
		return nil, fileErr("This file could not be opened. Upload the Excel file you downloaded, or a CSV file.")
	} else {
		r := csv.NewReader(strings.NewReader(strings.TrimPrefix(string(b), "\ufeff")))
		r.FieldsPerRecord = -1
		r.LazyQuotes = true
		var grid [][]string
		for {
			rec, err := r.Read()
			if err == io.EOF {
				break
			}
			if err != nil {
				return nil, fileErr("This file could not be opened. Upload the Excel file you downloaded, or a CSV file.")
			}
			grid = append(grid, rec)
		}
		grids = append(grids, grid)
	}
	for _, grid := range grids {
		for i := 0; i < len(grid) && i < 10; i++ {
			if len(headerColumns(grid[i])) >= 2 {
				return grid, nil
			}
		}
	}
	return nil, fileErr(`We could not find the "Full name" and "Phone" columns. Use the Excel file you downloaded and keep its first row.`)
}

// readExistingFile is readExistingResidentsFile.
func readExistingFile(b []byte, currentPeriod string) (rows []fileRow, notes []string, err error) {
	if len(b) == 0 {
		return nil, nil, fileErr("This file is empty.")
	}
	if len(b) > maxFileBytes {
		return nil, nil, fileErr("This file is too big. Keep it under 2 MB.")
	}
	grid, err := gridFromBytes(b)
	if err != nil {
		return nil, nil, err
	}
	header := -1
	for i := 0; i < len(grid) && i < 10; i++ {
		if len(headerColumns(grid[i])) >= 2 {
			header = i
			break
		}
	}
	columns := headerColumns(grid[header])
	found := map[string]bool{}
	for _, k := range columns {
		found[k] = true
	}
	if !found["fullName"] || !found["phone"] {
		return nil, nil, fileErr(`The file needs a "Full name" column and a "Phone" column in its first row.`)
	}
	for index := header + 1; index < len(grid); index++ {
		cells := grid[index]
		value := func(key string) string {
			for col, k := range columns {
				if k == key && col < len(cells) {
					return strings.TrimSpace(cells[col])
				}
			}
			return ""
		}
		blank := true
		for col := range columns {
			if col < len(cells) && strings.TrimSpace(cells[col]) != "" {
				blank = false
			}
		}
		if blank {
			continue
		}
		if len(rows) >= maxFileRows {
			notes = append(notes, fmt.Sprintf("Only the first %d residents were read. Upload the rest in a second file.", maxFileRows))
			break
		}
		line := index + 1
		cannot := func(label, text string) {
			notes = append(notes, fmt.Sprintf(`Line %d: could not read %s "%s".`, line, label, text))
		}
		deposit, depOK := readRupees(value("depositPaid"))
		depositDue, depDueOK := readRupees(value("depositDue"))
		admissionDue, admDueOK := readRupees(value("admissionDue"))
		if !depDueOK {
			cannot("Deposit due", value("depositDue"))
		}
		if !admDueOK {
			cannot("Admission fee due", value("admissionDue"))
		}
		dues, duesOK := readRupees(value("oldDues"))
		monthsDue, monthsOK := readMonthsDue(value("monthsDue"))
		paidTillText, paidOK := readBsMonth(value("paidTill"))
		paidTill := paidTillText
		if monthsDue != nil {
			paidTill, _ = bs.AddMonths(currentPeriod, -*monthsDue)
		}
		joined, joinOK := readJoinedDate(value("joinedDate"))
		if !depOK {
			cannot("Deposit paid", value("depositPaid"))
		}
		if !duesOK {
			cannot("Old dues", value("oldDues"))
		}
		if !monthsOK {
			cannot("Months due", value("monthsDue"))
		}
		if monthsDue == nil && monthsOK && !paidOK {
			cannot("Rent paid till", value("paidTill"))
		}
		if !joinOK {
			cannot("Joined date", value("joinedDate"))
		}
		row := fileRow{Email: strings.ToLower(value("email")), FullName: strings.Join(strings.Fields(value("fullName")), " "), JoinedDate: joined, PaidTill: paidTill,
			Phone: readPhone(value("phone")), RoomNumber: value("roomNumber"), RoomType: value("roomType")}
		var formNotes []string
		row.Details, row.ResidentType, formNotes = readForm(value, cannot)
		for _, n := range formNotes {
			notes = append(notes, fmt.Sprintf("Line %d: %s", line, n))
		}
		if deposit != nil {
			row.DepositPaid = *deposit
		}
		if depositDue != nil {
			row.DepositDue = *depositDue
		}
		if admissionDue != nil {
			row.AdmissionDue = *admissionDue
		}
		if dues != nil {
			row.OldDues = *dues
		}
		rows = append(rows, row)
	}
	if len(rows) == 0 {
		return nil, nil, fileErr("No residents were found in this file.")
	}
	return rows, notes, nil
}

var birthShape = regexp.MustCompile(`^(\d{4})\s*[-/.]\s*(\d{1,2})\s*[-/.]\s*(\d{1,2})$`)

// readBirthDate is readBirthDate: kept as AD with the date as it was written.
// Nobody living in a hostel was born in AD 2022 or after, so from that year on
// it is a Nepali date. ok is false for text that is no date.
func readBirthDate(text string) (ad, calendar, entered string, ok bool) {
	m := birthShape.FindStringSubmatch(strings.TrimSpace(westernDigits(text)))
	if m == nil {
		return "", "", "", false
	}
	year, _ := strconv.Atoi(m[1])
	month, _ := strconv.Atoi(m[2])
	day, _ := strconv.Atoi(m[3])
	entered = fmt.Sprintf("%04d-%02d-%02d", year, month, day)
	if year < 2022 {
		_, err := time.Parse(time.DateOnly, entered)
		return entered, "AD", entered, year >= 1920 && err == nil
	}
	t, err := bs.FromBs(bs.Date{Day: day, Month: month, Year: year})
	if err != nil || t.After(time.Now()) {
		return "", "", "", false
	}
	return t.UTC().Format(time.DateOnly), "BS", entered, true
}

// formChoices are the form's boxes with fixed answers: the value, and what it is called.
var formChoices = map[string][][2]string{
	"gender":       {{"MALE", "Male"}, {"FEMALE", "Female"}, {"OTHER", "Other"}},
	"food":         {{"VEG", "Vegetarian"}, {"EGGETARIAN", "Only egg"}, {"NON_VEG", "Non-veg"}},
	"residentType": {{"STUDENT", "Student"}, {"WORKING_PROFESSIONAL", "Working professional"}, {"OTHER", "Other"}},
}

// readChoice is readChoice: one of a fixed list however it is written, or "".
func readChoice(text string, options [][2]string) string {
	letters := func(s string) string { return notLetter.ReplaceAllString(strings.ToLower(s), "") }
	key := letters(text)
	if key == "" {
		return ""
	}
	for _, o := range options {
		if key == letters(o[0]) || key == letters(o[1]) || (len(key) == 1 && strings.HasPrefix(letters(o[1]), key)) {
			return o[0]
		}
	}
	return ""
}

// readBloodGroup is readBloodGroup: `A+`, `a +ve`, `O negative`, or "".
func readBloodGroup(text string) string {
	key := strings.NewReplacer("POSITIVE", "+", "NEGATIVE", "-", "POS", "+", "NEG", "-", "VE", "", " ", "", "\t", "").Replace(strings.ToUpper(text))
	if key != "UNKNOWN" && slices.Contains(residents.BloodGroups, key) {
		return key
	}
	return ""
}

// formMax is MAX_TEXT: the longest text the details keep in a box.
var formMax = map[string]int{
	"citizenshipIssuedAt": 80, "citizenshipIssuedOn": 20, "citizenshipNo": 40, "classTime": 60, "district": 60, "fatherName": 120, "fatherOccupation": 80,
	"institution": 160, "levelOfStudy": 80, "localAddress": 160, "localName": 120, "localOccupation": 80, "localRelation": 60, "medicalNotes": 500, "motherName": 120, "motherOccupation": 80,
	"municipality": 80, "spouseName": 120, "spouseOccupation": 80, "stayDuration": 60, "tole": 160, "wardNo": 10,
}

// readForm is the file reader's share of the admission form: the line's details
// as the resident's record stores them (nil when it has none), what they are,
// and a note for anybody left out.
func readForm(value func(string) string, cannot func(label, text string)) (details ordered.Map, residentType string, notes []string) {
	got := map[string]string{}
	for _, c := range formColumns {
		text := value(c.key)
		if text == "" {
			continue
		}
		answer := ""
		switch c.key {
		case "dateOfBirth":
			if ad, calendar, entered, ok := readBirthDate(text); ok {
				answer, got["dateOfBirthCalendar"], got["dateOfBirthAsEntered"] = ad, calendar, entered
			}
		case "gender", "food", "residentType":
			answer = readChoice(text, formChoices[c.key])
		case "bloodGroup":
			answer = readBloodGroup(text)
		case "fatherPhone", "motherPhone", "spousePhone", "localPhone":
			answer = firstRunes(readPhone(text), 24)
		default:
			answer = strings.TrimSpace(firstRunes(text, formMax[c.key]))
		}
		if answer == "" {
			cannot(c.label, text)
			continue
		}
		got[c.key] = answer
	}

	set := func(m *ordered.Map, key, from string) {
		if v := got[from]; v != "" {
			*m = append(*m, ordered.Pair{Key: key, Value: v})
		}
	}
	// A person is kept under their name; anything else with no name is said so.
	named := func(prefix, who string) bool {
		if len([]rune(got[prefix+"Name"])) >= 2 {
			return true
		}
		for _, rest := range []string{"Phone", "Occupation", "Relation", "Address"} {
			if got[prefix+rest] != "" {
				notes = append(notes, "the "+who+" has no name, so their details were left out.")
				break
			}
		}
		return false
	}
	// The schema's own key order (residents.ParseDetails).
	for _, k := range []string{"dateOfBirth", "dateOfBirthCalendar", "dateOfBirthAsEntered", "gender", "bloodGroup", "food", "medicalNotes", "district", "municipality", "wardNo", "tole",
		"citizenshipNo", "citizenshipIssuedOn", "citizenshipIssuedAt", "institution", "levelOfStudy", "classTime", "stayDuration"} {
		set(&details, k, k)
	}
	family := []any{}
	for _, who := range []string{"father", "mother", "spouse"} {
		if !named(who, who) {
			continue
		}
		var m ordered.Map
		set(&m, "name", who+"Name")
		set(&m, "occupation", who+"Occupation")
		set(&m, "phone", who+"Phone")
		family = append(family, append(m, ordered.Pair{Key: "relation", Value: strings.ToUpper(who[:1]) + who[1:]}))
	}
	details = append(details, ordered.Pair{Key: "family", Value: family})
	if named("local", "local guardian") {
		if len([]rune(got["localRelation"])) < 2 {
			got["localRelation"] = "Local guardian"
		}
		var m ordered.Map
		set(&m, "name", "localName")
		set(&m, "occupation", "localOccupation")
		set(&m, "phone", "localPhone")
		set(&m, "relation", "localRelation")
		set(&m, "address", "localAddress")
		details = append(details, ordered.Pair{Key: "localGuardian", Value: m})
	}
	if residents.DetailsEmpty(details) {
		details = nil
	}
	return details, got["residentType"], notes
}

func firstRunes(s string, n int) string {
	if r := []rune(s); len(r) > n {
		return string(r[:n])
	}
	return s
}

// guideTyping stops the mistakes a filled file came back with (MV-10): a room type
// spelled its own way, a word for the months due, and a phone Excel took for a number.
func guideTyping(f *excelize.File, columns []fileColumn, roomsFrom, roomsTo int) error {
	text, err := f.NewStyle(&excelize.Style{NumFmt: 49})
	if err != nil {
		return err
	}
	for i, column := range columns {
		col, _ := excelize.ColumnNumberToName(i + 1)
		rule := excelize.NewDataValidation(true)
		rule.Sqref = fmt.Sprintf("%[1]s2:%[1]s%[2]d", col, maxFileRows+1)
		switch {
		case strings.HasSuffix(strings.ToLower(column.key), "phone"):
			if err := f.SetColStyle("Residents", col, text); err != nil {
				return err
			}
			continue
		case column.key == "roomType" && roomsTo >= roomsFrom:
			rule.SetSqrefDropList(fmt.Sprintf("'How to fill'!$A$%d:$A$%d", roomsFrom, roomsTo))
			rule.SetError(excelize.DataValidationErrorStyleStop, "Room type", "Pick a room type from the list.")
		case column.key == "monthsDue":
			if err := rule.SetRange(0, 99, excelize.DataValidationTypeWhole, excelize.DataValidationOperatorBetween); err != nil {
				return err
			}
			rule.SetError(excelize.DataValidationErrorStyleStop, "Months due", "Write a number: 0 if this month is paid, 1 if only this month is not.")
		default:
			continue
		}
		if err := f.AddDataValidation("Residents", rule); err != nil {
			return err
		}
	}
	return nil
}

type templateRoom struct {
	MonthlyRent *int64
	RoomType    string
}

// buildTemplate is buildExistingResidentsTemplate: the blank workbook with the
// hostel's room types on its help sheet.
func buildTemplate(currentMonth, hostelName string, roomNumbers []string, roomTypes []templateRoom) ([]byte, error) {
	withRooms := len(roomNumbers) > 0
	columns := append([]fileColumn{}, existingColumns...)
	if withRooms {
		columns = append(columns, roomNumberColumn)
	}
	var exampleRooms []string
	if withRooms {
		second := roomNumbers[0]
		if len(roomNumbers) > 1 {
			second = roomNumbers[1]
		}
		exampleRooms = []string{roomNumbers[0], second}
	}
	rentOf := func(r templateRoom) any {
		if r.MonthlyRent == nil {
			return ""
		}
		return *r.MonthlyRent
	}
	firstType, firstRent := "Double", any("")
	if len(roomTypes) > 0 {
		firstType, firstRent = roomTypes[0].RoomType, rentOf(roomTypes[0])
	}
	// The example shows the list's own columns; the form's are explained above it.
	shown := len(columns)
	columns = append(columns, formColumns...)
	labels := make([]any, len(columns))
	for i, c := range columns {
		labels[i] = c.label
	}
	help := [][]any{
		{"Residents already living in " + hostelName}, {}, {"Fill one line for each resident on the Residents sheet. Do not change the first line."},
		{"Columns with * are needed. The resident fills what you leave empty when they open the portal."}, {},
		{"Column", "What to write", "Needed"},
		{"Full name", "First and last name", "Yes"}, {"Phone", "Mobile number", "Yes"},
		{"Room type", "One of the room types below, written the same way", "Yes"},
		{"Monthly rent (Rs)", "Fills itself from the room type, from the rate card. Do not type in it", "Auto"},
		{"Deposit paid (Rs)", "Security deposit you are holding for them", "No"},
		{"Deposit due (Rs)", "Deposit they have not paid yet. Put on one bill with the admission fee", "No"},
		{"Admission fee due (Rs)", "Admission fee they have not paid yet. Put on the same bill", "No"},
		{"Months due", fmt.Sprintf("Months of rent not paid. 0 = %[1]s is paid. 1 = only %[1]s is not paid. 2 = this month and last month are not paid.", currentMonth), "Yes"},
		{"Old dues (Rs)", "Any other money they still owe you from before", "No"},
		{"Joined date", "Date they joined, like 2082-04-15 (Nepali date). Empty = the 1st of the month their rent is paid till", "No"},
		{"Email", "Their email. They open the portal with it", "No"},
	}
	if withRooms {
		help = append(help, []any{"Room no.", fmt.Sprintf("Their room number, like %s. The room type can be left empty then", roomNumbers[0]), "Yes"})
	}
	help = append(help,
		[]any{"Date of birth", "Like 2061-04-15 (Nepali date) or 2004-07-30 (English date)", "No"},
		[]any{"Gender", "Male, Female or Other", "No"},
		[]any{"They are a", "Student, Working professional or Other", "No"},
		[]any{"Blood group", "Like O+ or AB-", "No"},
		[]any{"Food", "Vegetarian, Only egg or Non-veg", "No"},
		[]any{"All other columns", "The same as your admission form", "No"},
		[]any{"Photo and ID document", "Not in this file. Add them in the sheet on the website, or the resident adds them", "No"})
	ex1 := []any{"Ram Thapa", "9841234567", firstType, firstRent, "10000", "", "", "1", "2500", "2082-04-15", ""}
	ex2 := []any{"Sita KC", "9801234567", firstType, firstRent, "10000", "", "", "0", "", "", ""}
	if withRooms {
		ex1, ex2 = append(ex1, exampleRooms[0]), append(ex2, exampleRooms[1])
	}
	help = append(help, []any{}, []any{"Example"}, labels[:shown], ex1, ex2, []any{}, []any{"Room types in this hostel", "Monthly rent from the rate card (Rs)"})
	roomsFrom := len(help) + 1
	for _, r := range roomTypes {
		help = append(help, []any{r.RoomType, rentOf(r)})
	}
	help = append(help, []any{}, []any{"Paid in advance? Write 0, then change it in the list after you upload."})
	roomsTo := roomsFrom + len(roomTypes) - 1

	f := excelize.NewFile()
	defer f.Close()
	if err := f.SetSheetName("Sheet1", "Residents"); err != nil {
		return nil, err
	}
	if _, err := f.NewSheet("How to fill"); err != nil {
		return nil, err
	}
	if err := f.SetSheetRow("Residents", "A1", &labels); err != nil {
		return nil, err
	}
	if len(roomTypes) > 0 {
		for line := 2; line <= maxFileRows+1; line++ {
			cell := "D" + strconv.Itoa(line)
			formula := fmt.Sprintf(`IF($C%[1]d="","",IFERROR(VLOOKUP($C%[1]d,'How to fill'!$A$%[2]d:$B$%[3]d,2,FALSE),""))`, line, roomsFrom, roomsTo)
			if err := f.SetCellFormula("Residents", cell, formula); err != nil {
				return nil, err
			}
		}
	}
	widths := []float64{26, 15, 18, 18, 18, 18, 22, 14, 16, 15, 28}
	if withRooms {
		widths = append(widths, 10)
	}
	for range formColumns {
		widths = append(widths, 20)
	}
	for i, w := range widths {
		col, _ := excelize.ColumnNumberToName(i + 1)
		_ = f.SetColWidth("Residents", col, col, w)
	}
	for r, row := range help {
		ref, _ := excelize.CoordinatesToCellName(1, r+1)
		if len(row) == 0 {
			continue
		}
		if err := f.SetSheetRow("How to fill", ref, &row); err != nil {
			return nil, err
		}
	}
	for i, w := range []float64{26, 60, 10} {
		col, _ := excelize.ColumnNumberToName(i + 1)
		_ = f.SetColWidth("How to fill", col, col, w)
	}
	if err := guideTyping(f, columns, roomsFrom, roomsTo); err != nil {
		return nil, err
	}
	buf, err := f.WriteToBuffer()
	if err != nil {
		return nil, err
	}
	return buf.Bytes(), nil
}
