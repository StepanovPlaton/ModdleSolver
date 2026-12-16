<?php
/**
 * Moodle Solver stand seeder.
 *
 * Creates a test course, users and two quizzes that cover all six supported
 * question types, images, text formulas, shuffled answers and delayed feedback.
 * Runs through Moodle CLI APIs and is idempotent. Use --reset to recreate the
 * test course from scratch.
 *
 * @package   local_moodlesolver
 * @copyright 2026 Moodle Solver
 * @license   http://www.gnu.org/copyleft/gpl.html GNU GPL v3 or later
 */

define('CLI_SCRIPT', true);

$configpath = getenv('MOODLE_CONFIG') ?: '/var/www/html/config.php';
require($configpath);

require_once($CFG->libdir . '/clilib.php');
require_once($CFG->dirroot . '/course/lib.php');
require_once($CFG->dirroot . '/course/modlib.php');
require_once($CFG->dirroot . '/user/lib.php');
require_once($CFG->dirroot . '/lib/enrollib.php');
require_once($CFG->dirroot . '/lib/questionlib.php');
require_once($CFG->libdir . '/questionlib.php');
require_once($CFG->dirroot . '/question/format.php');
require_once($CFG->dirroot . '/question/format/xml/format.php');
require_once($CFG->dirroot . '/mod/quiz/locallib.php');

const MS_COURSE_SHORTNAME = 'moodle-solver-test';
const MS_COURSE_IDNUMBER = 'moodle-solver-test';
const MS_CATEGORY_NAME = 'Moodle Solver Questions';
const MS_STUDENT_USERNAME = 'student';
const MS_STUDENT_PASSWORD = 'Student123!';
const MS_QUIZ_A_IDNUMBER = 'moodle-solver-quiz-a';
const MS_QUIZ_B_IDNUMBER = 'moodle-solver-quiz-b';

[$options, $unrecognised] = cli_get_params(
    ['help' => false, 'reset' => false],
    ['h' => 'help']
);

if ($unrecognised) {
    cli_error('Unknown option: ' . implode(' ', $unrecognised));
}

if ($options['help']) {
    echo "Moodle Solver stand seeder\n\n";
    echo "Options:\n";
    echo "  --reset   Delete and recreate the test course and quizzes.\n";
    echo "  -h        Show this help.\n";
    exit(0);
}

$reset = !empty($options['reset']);

/**
 * Print a seeder log line.
 */
function ms_log(string $message): void {
    echo '[moodle-solver] ' . $message . "\n";
}

/**
 * XML-escape text.
 */
function ms_x(string $text): string {
    return htmlspecialchars($text, ENT_QUOTES | ENT_XML1, 'UTF-8');
}

/**
 * Build a <text> block with optional embedded files.
 *
 * @param string $text HTML content.
 * @param array<string,string> $files filename => binary content.
 */
function ms_text_block(string $text, array $files = []): string {
    $out = '<text><![CDATA[' . $text . ']]></text>';
    foreach ($files as $name => $bytes) {
        $out .= '<file name="' . ms_x($name) . '" path="/" encoding="base64">'
            . base64_encode($bytes) . '</file>';
    }
    return $out;
}

/** Create a GD canvas with a light background. */
function ms_canvas(int $width, int $height) {
    $im = imagecreatetruecolor($width, $height);
    $bg = imagecolorallocate($im, 250, 250, 252);
    imagefilledrectangle($im, 0, 0, $width, $height, $bg);
    return $im;
}

/** Encode a GD image as PNG bytes. */
function ms_png($im): string {
    ob_start();
    imagepng($im);
    $data = ob_get_clean();
    imagedestroy($im);
    return $data;
}

/** Encode a GD image as JPEG bytes. */
function ms_jpeg($im): string {
    ob_start();
    imagejpeg($im, null, 90);
    $data = ob_get_clean();
    imagedestroy($im);
    return $data;
}

/** Deterministic shape image used by image-only answer options. */
function ms_shape_png(string $shape): string {
    $size = 180;
    $im = ms_canvas($size, $size);
    $fill = imagecolorallocate($im, 70, 130, 200);
    $border = imagecolorallocate($im, 20, 40, 80);
    imagesetthickness($im, 5);

    switch ($shape) {
        case 'triangle':
            $points = [90, 20, 20, 150, 160, 150];
            imagefilledpolygon($im, $points, $fill);
            imagepolygon($im, $points, $border);
            break;
        case 'square':
            imagefilledrectangle($im, 30, 30, 150, 150, $fill);
            imagerectangle($im, 30, 30, 150, 150, $border);
            break;
        case 'circle':
            imagefilledellipse($im, 90, 90, 130, 130, $fill);
            imageellipse($im, 90, 90, 130, 130, $border);
            break;
        case 'pentagon':
            $points = [];
            for ($i = 0; $i < 5; $i++) {
                $angle = deg2rad(-90 + $i * 72);
                $points[] = (int) round(90 + 65 * cos($angle));
                $points[] = (int) round(95 + 65 * sin($angle));
            }
            imagefilledpolygon($im, $points, $fill);
            imagepolygon($im, $points, $border);
            break;
    }
    return ms_png($im);
}

/** Expression image for the multiple choice question. */
function ms_expression_jpeg(): string {
    $im = ms_canvas(460, 150);
    $border = imagecolorallocate($im, 40, 60, 110);
    imagesetthickness($im, 4);
    imagerectangle($im, 6, 6, 453, 143, $border);
    $text = '2^3 + 4 = ?';
    $font = 5;
    $tw = imagefontwidth($font) * strlen($text);
    $th = imagefontheight($font);
    $color = imagecolorallocate($im, 20, 30, 60);
    imagestring($im, $font, (int) ((460 - $tw) / 2), (int) ((150 - $th) / 2), $text, $color);
    return ms_jpeg($im);
}

/** Percent task image for the numerical question. */
function ms_percent_jpeg(): string {
    $im = ms_canvas(460, 150);
    $accent = imagecolorallocate($im, 60, 150, 90);
    imagefilledrectangle($im, 0, 0, 460, 150, imagecolorallocate($im, 235, 248, 238));
    imagesetthickness($im, 4);
    imagerectangle($im, 6, 6, 453, 143, $accent);
    $text = '200 x 15% = ?';
    $font = 5;
    $tw = imagefontwidth($font) * strlen($text);
    $th = imagefontheight($font);
    $color = imagecolorallocate($im, 20, 70, 40);
    imagestring($im, $font, (int) ((460 - $tw) / 2), (int) ((150 - $th) / 2), $text, $color);
    return ms_jpeg($im);
}

/** SVG scheme with a right triangle labeled 3-4-5. */
function ms_triangle_svg(): string {
    return <<<'SVG'
<svg xmlns="http://www.w3.org/2000/svg" width="320" height="240" viewBox="0 0 320 240">
  <rect width="320" height="240" fill="#fafafc"/>
  <polygon points="60,190 60,50 250,190" fill="#dbeafe" stroke="#1e3a8a" stroke-width="3"/>
  <polyline points="60,170 80,170 80,190" fill="none" stroke="#1e3a8a" stroke-width="2"/>
  <text x="30" y="125" font-family="Arial, sans-serif" font-size="18" fill="#111827">3</text>
  <text x="155" y="215" font-family="Arial, sans-serif" font-size="18" fill="#111827">4</text>
  <text x="175" y="110" font-family="Arial, sans-serif" font-size="18" fill="#111827">5</text>
</svg>
SVG;
}

/** Build a multiple choice question XML. */
function ms_xml_multichoice(string $idnumber, string $name, string $qtext, array $qfiles,
        array $answers, bool $single, bool $shuffle): string {
    $x = '<question type="multichoice">';
    $x .= '<name><text>' . ms_x($name) . '</text></name>';
    $x .= '<questiontext format="html">' . ms_text_block($qtext, $qfiles) . '</questiontext>';
    $x .= '<generalfeedback format="html"><text></text></generalfeedback>';
    $x .= '<defaultgrade>1.0000000</defaultgrade><penalty>0.3333333</penalty><hidden>0</hidden>';
    $x .= '<idnumber>' . ms_x($idnumber) . '</idnumber>';
    $x .= '<single>' . ($single ? 'true' : 'false') . '</single>';
    $x .= '<shuffleanswers>' . ($shuffle ? 'true' : 'false') . '</shuffleanswers>';
    $x .= '<answernumbering>abc</answernumbering><showstandardinstruction>1</showstandardinstruction>';
    $x .= '<correctfeedback format="html"><text>Верно.</text></correctfeedback>';
    $x .= '<partiallycorrectfeedback format="html"><text>Частично верно.</text></partiallycorrectfeedback>';
    $x .= '<incorrectfeedback format="html"><text>Неверно.</text></incorrectfeedback>';
    if (!$single) {
        $x .= '<shownumcorrect/>';
    }
    foreach ($answers as $answer) {
        $x .= '<answer fraction="' . (int) $answer['fraction'] . '" format="html">';
        $x .= ms_text_block($answer['text'], $answer['files'] ?? []);
        $x .= '<feedback format="html"><text><![CDATA[' . ($answer['feedback'] ?? '') . ']]></text></feedback>';
        $x .= '</answer>';
    }
    $x .= '</question>';
    return $x;
}

/** Build a true/false question XML. */
function ms_xml_truefalse(string $idnumber, string $name, string $qtext, array $qfiles,
        bool $correct, string $feedbacktrue, string $feedbackfalse): string {
    $x = '<question type="truefalse">';
    $x .= '<name><text>' . ms_x($name) . '</text></name>';
    $x .= '<questiontext format="html">' . ms_text_block($qtext, $qfiles) . '</questiontext>';
    $x .= '<generalfeedback format="html"><text></text></generalfeedback>';
    $x .= '<defaultgrade>1.0000000</defaultgrade><penalty>1.0000000</penalty><hidden>0</hidden>';
    $x .= '<idnumber>' . ms_x($idnumber) . '</idnumber>';
    foreach ([true, false] as $value) {
        $fraction = ($value === $correct) ? 100 : 0;
        $feedback = $value ? $feedbacktrue : $feedbackfalse;
        $x .= '<answer fraction="' . $fraction . '"><text>' . ($value ? 'true' : 'false') . '</text>';
        $x .= '<feedback format="html"><text><![CDATA[' . $feedback . ']]></text></feedback></answer>';
    }
    $x .= '</question>';
    return $x;
}

/** Build a short answer question XML. */
function ms_xml_shortanswer(string $idnumber, string $name, string $qtext, array $qfiles,
        array $answers, bool $usecase = false): string {
    $x = '<question type="shortanswer">';
    $x .= '<name><text>' . ms_x($name) . '</text></name>';
    $x .= '<questiontext format="html">' . ms_text_block($qtext, $qfiles) . '</questiontext>';
    $x .= '<generalfeedback format="html"><text></text></generalfeedback>';
    $x .= '<defaultgrade>1.0000000</defaultgrade><penalty>0.3333333</penalty><hidden>0</hidden>';
    $x .= '<idnumber>' . ms_x($idnumber) . '</idnumber>';
    $x .= '<usecase>' . ($usecase ? 1 : 0) . '</usecase>';
    foreach ($answers as $answer) {
        $x .= '<answer fraction="' . (int) $answer['fraction'] . '"><text>' . ms_x($answer['text']) . '</text>';
        $x .= '<feedback format="html"><text><![CDATA[' . ($answer['feedback'] ?? '') . ']]></text></feedback></answer>';
    }
    $x .= '</question>';
    return $x;
}

/** Build a matching question XML. */
function ms_xml_match(string $idnumber, string $name, string $qtext, array $qfiles,
        array $pairs, bool $shuffle = true): string {
    $x = '<question type="match">';
    $x .= '<name><text>' . ms_x($name) . '</text></name>';
    $x .= '<questiontext format="html">' . ms_text_block($qtext, $qfiles) . '</questiontext>';
    $x .= '<generalfeedback format="html"><text></text></generalfeedback>';
    $x .= '<defaultgrade>1.0000000</defaultgrade><penalty>0.3333333</penalty><hidden>0</hidden>';
    $x .= '<idnumber>' . ms_x($idnumber) . '</idnumber>';
    $x .= '<shuffleanswers>' . ($shuffle ? 'true' : 'false') . '</shuffleanswers>';
    foreach ($pairs as $pair) {
        $x .= '<subquestion>';
        $x .= ms_text_block($pair['stem']);
        $x .= '<answer>' . ms_text_block($pair['choice']) . '</answer>';
        $x .= '</subquestion>';
    }
    $x .= '</question>';
    return $x;
}

/** Build an essay question XML. */
function ms_xml_essay(string $idnumber, string $name, string $qtext, array $qfiles,
        string $graderinfo): string {
    $x = '<question type="essay">';
    $x .= '<name><text>' . ms_x($name) . '</text></name>';
    $x .= '<questiontext format="html">' . ms_text_block($qtext, $qfiles) . '</questiontext>';
    $x .= '<generalfeedback format="html"><text></text></generalfeedback>';
    $x .= '<defaultgrade>1.0000000</defaultgrade><penalty>0.0000000</penalty><hidden>0</hidden>';
    $x .= '<idnumber>' . ms_x($idnumber) . '</idnumber>';
    $x .= '<responseformat>editor</responseformat>';
    $x .= '<responserequired>1</responserequired>';
    $x .= '<responsefieldlines>10</responsefieldlines>';
    $x .= '<attachments>0</attachments><attachmentsrequired>0</attachmentsrequired>';
    $x .= '<graderinfo format="html"><text><![CDATA[' . $graderinfo . ']]></text></graderinfo>';
    $x .= '<responsetemplate format="html"><text></text></responsetemplate>';
    $x .= '</question>';
    return $x;
}

/** Build a numerical question XML. */
function ms_xml_numerical(string $idnumber, string $name, string $qtext, array $qfiles,
        string $value, string $tolerance, string $feedback): string {
    $x = '<question type="numerical">';
    $x .= '<name><text>' . ms_x($name) . '</text></name>';
    $x .= '<questiontext format="html">' . ms_text_block($qtext, $qfiles) . '</questiontext>';
    $x .= '<generalfeedback format="html"><text></text></generalfeedback>';
    $x .= '<defaultgrade>1.0000000</defaultgrade><penalty>0.3333333</penalty><hidden>0</hidden>';
    $x .= '<idnumber>' . ms_x($idnumber) . '</idnumber>';
    $x .= '<answer fraction="100"><text>' . ms_x($value) . '</text>';
    $x .= '<tolerance>' . ms_x($tolerance) . '</tolerance>';
    $x .= '<feedback format="html"><text><![CDATA[' . $feedback . ']]></text></feedback></answer>';
    $x .= '<unitgradingtype>0</unitgradingtype><unitpenalty>0.1000000</unitpenalty>';
    $x .= '<showunits>3</showunits><unitsleft>0</unitsleft>';
    $x .= '</question>';
    return $x;
}

/**
 * Return the default course category id.
 */
function ms_default_category_id(): int {
    $category = \core_course_category::get_default();
    return (int) $category->id;
}

/**
 * Ensure the test student exists and return its record.
 */
function ms_ensure_student(): stdClass {
    global $DB;

    $user = $DB->get_record('user', ['username' => MS_STUDENT_USERNAME, 'deleted' => 0]);
    if ($user) {
        return $user;
    }

    $user = new stdClass();
    $user->username = MS_STUDENT_USERNAME;
    $user->password = MS_STUDENT_PASSWORD;
    $user->firstname = 'Тест';
    $user->lastname = 'Студент';
    $user->email = 'student@example.com';
    $user->auth = 'manual';
    $user->confirmed = 1;
    $user->mnethostid = $GLOBALS['CFG']->mnet_localhost_id;
    $user->lang = 'ru';
    $user->city = 'Самара';
    $user->country = 'RU';
    $user->id = user_create_user($user, true, false);

    ms_log('Создан тестовый студент: ' . MS_STUDENT_USERNAME);
    return $DB->get_record('user', ['id' => $user->id], '*', MUST_EXIST);
}

/**
 * Add the student to the course through manual enrolment.
 */
function ms_enroll_student(stdClass $course, stdClass $student): void {
    global $DB;

    $roleid = (int) $DB->get_field('role', 'id', ['shortname' => 'student'], MUST_EXIST);

    if (!enrol_try_internal_enrol($course->id, $student->id, $roleid)) {
        $plugin = enrol_get_plugin('manual');
        if ($plugin) {
            $instances = enrol_get_instances($course->id, false);
            $manual = null;
            foreach ($instances as $instance) {
                if ($instance->enrol === 'manual') {
                    $manual = $instance;
                    break;
                }
            }
            if (!$manual) {
                $plugin->add_default_instance($course);
                foreach (enrol_get_instances($course->id, false) as $instance) {
                    if ($instance->enrol === 'manual') {
                        $manual = $instance;
                        break;
                    }
                }
            }
            if ($manual) {
                $plugin->enrol_user($manual, $student->id, $roleid);
            }
        }
    }
}

/**
 * Create the question category inside the course context.
 */
function ms_question_category(stdClass $course): stdClass {
    global $DB;

    $context = context_course::instance($course->id);
    $top = question_get_top_category($context->id, true);

    $existing = $DB->get_record('question_categories', [
        'contextid' => $context->id,
        'name' => MS_CATEGORY_NAME,
        'parent' => $top->id,
    ]);
    if ($existing) {
        return $existing;
    }

    $category = new stdClass();
    $category->name = MS_CATEGORY_NAME;
    $category->info = '';
    $category->infoformat = FORMAT_HTML;
    $category->contextid = $context->id;
    $category->parent = $top->id;
    $category->sortorder = 999;
    $category->stamp = make_unique_id_code();
    $category->id = $DB->insert_record('question_categories', $category);

    return $DB->get_record('question_categories', ['id' => $category->id], '*', MUST_EXIST);
}

/**
 * Build the question bank XML for all test questions.
 */
function ms_questions_xml(): string {
    $expr = ms_expression_jpeg();
    $percent = ms_percent_jpeg();
    $svg = ms_triangle_svg();

    $shapes = [
        'a' => ms_shape_png('circle'),
        'b' => ms_shape_png('triangle'),
        'c' => ms_shape_png('square'),
        'd' => ms_shape_png('pentagon'),
    ];

    $xml = '<?xml version="1.0" encoding="UTF-8"?>' . "\n<quiz>\n";

    // Test A, question 1: single choice with a JPEG expression image.
    $xml .= ms_xml_multichoice('test-a-q01-single', 'A1. Один ответ с изображением',
        '<p>На изображении записано выражение. Вычислите его значение.</p>'
            . '<p><img src="@@PLUGINFILE@@/expression.jpg" alt="Выражение 2 в кубе плюс 4" width="460" height="150"></p>'
            . '<p>Формула для проверки: \(2^3 + 4\).</p>',
        ['expression.jpg' => $expr],
        [
            ['text' => '<p>12</p>', 'fraction' => 100, 'feedback' => 'Верно: \(2^3 = 8\), \(8 + 4 = 12\).'],
            ['text' => '<p>10</p>', 'fraction' => 0, 'feedback' => 'Проверьте порядок действий.'],
            ['text' => '<p>14</p>', 'fraction' => 0, 'feedback' => 'Проверьте вычисление степени.'],
            ['text' => '<p>16</p>', 'fraction' => 0, 'feedback' => 'Проверьте вычисление степени.'],
        ], true, true);

    // Test A, question 2: multiple choice with an SVG scheme.
    $xml .= ms_xml_multichoice('test-a-q02-multi', 'A2. Несколько ответов со схемой',
        '<p>На схеме изображён прямоугольный треугольник с катетами 3 и 4 и гипотенузой 5.</p>'
            . '<p><img src="@@PLUGINFILE@@/schema.svg" alt="Схема прямоугольного треугольника" width="320" height="240"></p>'
            . '<p>Выберите все верные утверждения.</p>',
        ['schema.svg' => $svg],
        [
            ['text' => '<p>Катеты равны 3 и 4.</p>', 'fraction' => 50],
            ['text' => '<p>Гипотенуза равна 5.</p>', 'fraction' => 50],
            ['text' => '<p>Площадь треугольника равна 12.</p>', 'fraction' => 0],
            ['text' => '<p>Треугольник равносторонний.</p>', 'fraction' => 0],
        ], false, true);

    // Test A, question 3: options that consist only of images.
    $xml .= ms_xml_multichoice('test-a-q03-images', 'A3. Варианты только из изображений',
        '<p>Какая фигура имеет ровно три стороны?</p>',
        [],
        [
            ['text' => '<p><img src="@@PLUGINFILE@@/opt-a.png" alt="" width="180" height="180"></p>',
                'fraction' => 0, 'files' => ['opt-a.png' => $shapes['a']]],
            ['text' => '<p><img src="@@PLUGINFILE@@/opt-b.png" alt="" width="180" height="180"></p>',
                'fraction' => 100, 'files' => ['opt-b.png' => $shapes['b']]],
            ['text' => '<p><img src="@@PLUGINFILE@@/opt-c.png" alt="" width="180" height="180"></p>',
                'fraction' => 0, 'files' => ['opt-c.png' => $shapes['c']]],
            ['text' => '<p><img src="@@PLUGINFILE@@/opt-d.png" alt="" width="180" height="180"></p>',
                'fraction' => 0, 'files' => ['opt-d.png' => $shapes['d']]],
        ], true, true);

    // Test A, question 4: true/false.
    $xml .= ms_xml_truefalse('test-a-q04-truefalse', 'A4. Верно или неверно',
        '<p>Утверждение: \(\sqrt{16} = 4\).</p>',
        [],
        true,
        'Верно: квадратный корень из 16 равен 4.',
        'Неверно: \(4^2 = 16\), поэтому корень равен 4.');

    // Test A, question 5: short answer.
    $xml .= ms_xml_shortanswer('test-a-q05-shortanswer', 'A5. Короткий ответ',
        '<p>Запишите столицу Франции одним словом.</p>',
        [],
        [
            ['text' => 'Париж', 'fraction' => 100, 'feedback' => 'Верно.'],
            ['text' => 'Paris', 'fraction' => 100, 'feedback' => 'Верно (допустимо написание латиницей).'],
            ['text' => '*', 'fraction' => 0, 'feedback' => 'Проверьте название столицы.'],
        ]);

    // Test A, question 6: matching.
    $xml .= ms_xml_match('test-a-q06-match', 'A6. Сопоставление',
        '<p>Сопоставьте выражения и их значения.</p>',
        [],
        [
            ['stem' => '2 + 2', 'choice' => '4'],
            ['stem' => '3 × 3', 'choice' => '9'],
            ['stem' => '10 ÷ 2', 'choice' => '5'],
        ]);

    // Test A, question 7: essay.
    $xml .= ms_xml_essay('test-a-q07-essay', 'A7. Эссе',
        '<p>Опишите алгоритм решения квадратного уравнения \(ax^2 + bx + c = 0\).</p>',
        [],
        'Ожидается описание дискриминанта, анализа его знака и нахождения корней.');

    // Test A, question 8: numerical with a JPEG image.
    $xml .= ms_xml_numerical('test-a-q08-numerical', 'A8. Числовой ответ',
        '<p>Найдите 15% от 200. Введите только число.</p>'
            . '<p><img src="@@PLUGINFILE@@/percent.jpg" alt="Задача: 200 умножить на 15 процентов" width="460" height="150"></p>',
        ['percent.jpg' => $percent],
        '30', '0.01', 'Верно: \(200 \cdot 0{,}15 = 30\).');

    // Test B, questions 9-12: several questions on one page.
    $xml .= ms_xml_truefalse('test-b-q09-truefalse', 'B1. Верно или неверно',
        '<p>Утверждение: \(7\) — простое число.</p>',
        [], true,
        'Верно: 7 делится только на 1 и на себя.',
        'Неверно: у числа 7 нет делителей кроме 1 и 7.');

    $xml .= ms_xml_shortanswer('test-b-q10-shortanswer', 'B2. Короткий ответ',
        '<p>Сколько будет \(6 \cdot 7\)?</p>',
        [],
        [
            ['text' => '42', 'fraction' => 100, 'feedback' => 'Верно.'],
            ['text' => '*', 'fraction' => 0, 'feedback' => 'Проверьте таблицу умножения.'],
        ]);

    $xml .= ms_xml_multichoice('test-b-q11-single', 'B3. Один ответ',
        '<p>Чему равно \(2^{10}\)?</p>',
        [],
        [
            ['text' => '<p>512</p>', 'fraction' => 0],
            ['text' => '<p>1024</p>', 'fraction' => 100],
            ['text' => '<p>2048</p>', 'fraction' => 0],
            ['text' => '<p>100</p>', 'fraction' => 0],
        ], true, true);

    $xml .= ms_xml_numerical('test-b-q12-numerical', 'B4. Числовой ответ',
        '<p>Найдите периметр квадрата со стороной 7.</p>',
        [], '28', '0.01', 'Верно: \(4 \cdot 7 = 28\).');

    $xml .= "</quiz>\n";
    return $xml;
}

/**
 * Create the test course and all questions/quizzes.
 *
 * @return array{0: stdClass, 1: stdClass, 2: stdClass}
 */
function ms_seed_course(): array {
    global $DB, $CFG;

    $coursedata = new stdClass();
    $coursedata->fullname = 'Moodle Solver Test Course';
    $coursedata->shortname = MS_COURSE_SHORTNAME;
    $coursedata->idnumber = MS_COURSE_IDNUMBER;
    $coursedata->category = ms_default_category_id();
    $coursedata->format = 'topics';
    $coursedata->visible = 1;
    $coursedata->summary = '<p>Тестовый курс для проверки расширения Moodle Solver.</p>';
    $coursedata->summaryformat = FORMAT_HTML;
    $coursedata->lang = '';
    $course = create_course($coursedata);

    ms_log('Создан курс: ' . $course->fullname);

    course_create_sections_if_missing($course, [1, 2]);
    $course = get_course($course->id);

    $student = ms_ensure_student();
    ms_enroll_student($course, $student);
    ms_log('Студент записан на курс.');

    $category = ms_question_category($course);

    $xml = ms_questions_xml();
    $xmlpath = tempnam(sys_get_temp_dir(), 'mssolver_');
    file_put_contents($xmlpath, $xml);

    $qformat = new qformat_xml();
    $qformat->setCategory($category);
    $qformat->setCourse($course);
    $qformat->setFilename($xmlpath);
    $qformat->setRealfilename('moodle-solver-questions.xml');
    $qformat->setMatchgrades('error');
    $qformat->setCatfromfile(0);
    $qformat->setContextfromfile(0);
    $qformat->setStoponerror(true);
    $qformat->set_display_progress(false);

    $imported = $qformat->importprocess();
    @unlink($xmlpath);

    if (!$imported || count($qformat->questionids) !== 12) {
        throw new RuntimeException('Не удалось импортировать вопросы (ожидалось 12, получено '
            . count($qformat->questionids) . ').');
    }

    ms_log('Импортировано вопросов: ' . count($qformat->questionids));
    $questions = $qformat->questionids;

    $quizA = ms_create_quiz($course, MS_QUIZ_A_IDNUMBER, 'Тест A: все типы вопросов', 1, 1,
        'По одному вопросу на страницу. Все поддерживаемые типы вопросов, изображения и формулы.');
    for ($i = 0; $i < 8; $i++) {
        quiz_add_quiz_question($questions[$i], $quizA, $i + 1);
    }
    ms_finalise_quiz($quizA);

    $quizB = ms_create_quiz($course, MS_QUIZ_B_IDNUMBER, 'Тест B: несколько вопросов на странице', 2, 2,
        'Несколько вопросов на одной странице для проверки независимых групп иконок и очереди запросов.');
    quiz_add_quiz_question($questions[8], $quizB, 1);
    quiz_add_quiz_question($questions[9], $quizB, 1);
    quiz_add_quiz_question($questions[10], $quizB, 2);
    quiz_add_quiz_question($questions[11], $quizB, 2);
    ms_finalise_quiz($quizB);

    rebuild_course_cache($course->id, true);
    ms_log('Созданы тесты A и B.');

    return [$course, $quizA, $quizB];
}

/**
 * Create a quiz activity with delayed feedback settings.
 */
function ms_create_quiz(stdClass $course, string $idnumber, string $name, int $questionsperpage,
        int $section, string $intro): stdClass {
    global $DB;

    $moduleid = (int) $DB->get_field('modules', 'id', ['name' => 'quiz'], MUST_EXIST);

    $moduleinfo = (object) [
        'modulename' => 'quiz',
        'module' => $moduleid,
        'course' => $course->id,
        'section' => $section,
        'visible' => 1,
        'visibleoncoursepage' => 1,
        'cmidnumber' => $idnumber,
        'groupmode' => 0,
        'groupingid' => 0,
        'name' => $name,
        'intro' => '<p>' . $intro . '</p>',
        'introformat' => FORMAT_HTML,
        'timeopen' => 0,
        'timeclose' => 0,
        'preferredbehaviour' => 'deferredfeedback',
        'attempts' => 0,
        'attemptonlast' => 0,
        'grademethod' => QUIZ_GRADEHIGHEST,
        'decimalpoints' => 2,
        'questiondecimalpoints' => -1,
        'attemptduring' => 0,
        'correctnessduring' => 0,
        'maxmarksduring' => 0,
        'marksduring' => 0,
        'specificfeedbackduring' => 0,
        'generalfeedbackduring' => 0,
        'rightanswerduring' => 0,
        'overallfeedbackduring' => 0,
        'attemptimmediately' => 1,
        'correctnessimmediately' => 1,
        'maxmarksimmediately' => 1,
        'marksimmediately' => 1,
        'specificfeedbackimmediately' => 1,
        'generalfeedbackimmediately' => 1,
        'rightanswerimmediately' => 1,
        'overallfeedbackimmediately' => 1,
        'attemptopen' => 1,
        'correctnessopen' => 1,
        'maxmarksopen' => 1,
        'marksopen' => 1,
        'specificfeedbackopen' => 1,
        'generalfeedbackopen' => 1,
        'rightansweropen' => 1,
        'overallfeedbackopen' => 1,
        'attemptclosed' => 1,
        'correctnessclosed' => 1,
        'maxmarksclosed' => 1,
        'marksclosed' => 1,
        'specificfeedbackclosed' => 1,
        'generalfeedbackclosed' => 1,
        'rightanswerclosed' => 1,
        'overallfeedbackclosed' => 1,
        'questionsperpage' => $questionsperpage,
        'shuffleanswers' => 1,
        'sumgrades' => 0,
        'grade' => 100,
        'timecreated' => time(),
        'timemodified' => time(),
        'timelimit' => 0,
        'overduehandling' => 'autosubmit',
        'graceperiod' => 86400,
        'quizpassword' => '',
        'subnet' => '',
        'browsersecurity' => '',
        'delay1' => 0,
        'delay2' => 0,
        'showuserpicture' => 0,
        'showblocks' => 0,
        'navmethod' => QUIZ_NAVMETHOD_FREE,
    ];

    $moduleinfo = add_moduleinfo($moduleinfo, $course);
    $quiz = $DB->get_record('quiz', ['id' => $moduleinfo->instance], '*', MUST_EXIST);
    $quiz->cmid = $moduleinfo->coursemodule;

    ms_log('Создан тест: ' . $name);
    return $quiz;
}

/**
 * Recompute grades metadata after question slots were added.
 */
function ms_finalise_quiz(stdClass $quiz): void {
    quiz_delete_previews($quiz);
    $quizobj = \mod_quiz\quiz_settings::create($quiz->id);
    $quizobj->get_grade_calculator()->recompute_quiz_sumgrades();
}

/**
 * Print the available test URLs.
 */
function ms_print_summary(stdClass $course, ?stdClass $quizA, ?stdClass $quizB): void {
    global $CFG;

    $www = $CFG->wwwroot;
    echo "\n";
    ms_log('Тестовые данные готовы.');
    echo '  Курс:   ' . $www . '/course/view.php?id=' . $course->id . "\n";
    if ($quizA) {
        echo '  Тест A: ' . $www . '/mod/quiz/view.php?id=' . $quizA->cmid . "\n";
    }
    if ($quizB) {
        echo '  Тест B: ' . $www . '/mod/quiz/view.php?id=' . $quizB->cmid . "\n";
    }
    echo '  Студент: ' . MS_STUDENT_USERNAME . ' / ' . MS_STUDENT_PASSWORD . "\n";
    echo "\n";
}

/**
 * Find an existing quiz activity by its course module idnumber.
 */
function ms_find_quiz(stdClass $course, string $idnumber): ?stdClass {
    global $DB;

    $cm = $DB->get_record('course_modules', ['course' => $course->id, 'idnumber' => $idnumber]);
    if (!$cm) {
        return null;
    }
    $quiz = $DB->get_record('quiz', ['id' => $cm->instance]);
    if (!$quiz) {
        return null;
    }
    $quiz->cmid = $cm->id;
    return $quiz;
}

try {
    \core\session\manager::set_user(get_admin());

    // The stand must not depend on the external MathJax CDN. TeX source stays
    // in the question text, which is exactly what the extension extracts.
    require_once($CFG->libdir . '/filterlib.php');
    filter_set_global_state('mathjaxloader', TEXTFILTER_DISABLED);

    $course = $DB->get_record('course', ['shortname' => MS_COURSE_SHORTNAME]);

    if ($course && $reset) {
        ms_log('Удаляю существующий тестовый курс...');
        delete_course($course, false);
        fix_course_sortorder();
        $course = null;
    }

    if ($course) {
        ms_log('Тестовый курс уже существует, наполнение не требуется.');
        ms_print_summary($course, ms_find_quiz($course, MS_QUIZ_A_IDNUMBER),
            ms_find_quiz($course, MS_QUIZ_B_IDNUMBER));
        exit(0);
    }

    try {
        [$course, $quizA, $quizB] = ms_seed_course();
    } catch (Throwable $e) {
        $broken = $DB->get_record('course', ['shortname' => MS_COURSE_SHORTNAME]);
        if ($broken) {
            delete_course($broken, false);
            fix_course_sortorder();
        }
        throw $e;
    }

    ms_print_summary($course, $quizA, $quizB);
} catch (Throwable $e) {
    fwrite(STDERR, "\n[moodle-solver] Ошибка наполнения: " . $e->getMessage() . "\n");
    fwrite(STDERR, $e->getFile() . ':' . $e->getLine() . "\n");
    exit(1);
}
