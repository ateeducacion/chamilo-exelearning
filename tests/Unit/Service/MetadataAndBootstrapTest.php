<?php

/* For licensing terms, see /license.txt */

declare(strict_types=1);

namespace Chamilo\PluginBundle\ExeLearning\Tests\Unit\Service;

use Chamilo\PluginBundle\ExeLearning\Service\EditorBootstrap;
use Chamilo\PluginBundle\ExeLearning\Service\PackageException;
use Chamilo\PluginBundle\ExeLearning\Service\PackageMetadata;
use Chamilo\PluginBundle\ExeLearning\Tests\Support\ZipFactory;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\TestWith;
use PHPUnit\Framework\TestCase;

/**
 * Metadata is read, never trusted as markup; the editor page gets exactly one
 * trusted parent origin.
 */
final class MetadataAndBootstrapTest extends TestCase
{
    protected function tearDown(): void
    {
        ZipFactory::cleanup();
    }

    public function testReadsOdeProperties(): void
    {
        $meta = PackageMetadata::fromContentXml(ZipFactory::CONTENT_XML);

        self::assertNotNull($meta);
        self::assertSame('Test package', $meta->title);
        self::assertSame('A description', $meta->description);
        self::assertSame('en', $meta->language);
        self::assertSame('CC BY-SA 4.0', $meta->license);
        self::assertSame('4.0', $meta->version);
    }

    public function testRejectsNonOdeAndBrokenXml(): void
    {
        self::assertNull(PackageMetadata::fromContentXml(''));
        self::assertNull(PackageMetadata::fromContentXml('<foo/>'));
        self::assertNull(PackageMetadata::fromContentXml('<ode><unclosed>'));
    }

    public function testDoesNotExpandExternalEntities(): void
    {
        $ode = '<ode><odeProperties><odeProperty><key>pp_title</key><value>&x;</value></odeProperty></odeProperties></ode>';
        $dtd = ZipFactory::raw('<!ENTITY x "from the DTD">');

        self::assertNull(PackageMetadata::fromContentXml('<?xml version="1.0"?><!DOCTYPE ode [<!ENTITY x SYSTEM "file:///etc/passwd">]>'.$ode));
        // The DTD of a real course is named in its DOCTYPE, but never read.
        self::assertSame('', PackageMetadata::fromContentXml('<!DOCTYPE ode SYSTEM "'.$dtd.'">'.$ode)?->title);
    }

    #[DataProvider('documents')]
    public function testReadsOnlyPlainDocumentsOfALimitedSize(string $xml, bool $read): void
    {
        self::assertSame($read, null !== PackageMetadata::fromContentXml($xml));
    }

    /**
     * @return iterable<string, array{string, bool}>
     */
    public static function documents(): iterable
    {
        $xml = '<?xml version="1.0" encoding="UTF-8"?>';
        $subset = '[<!ENTITY name "text">]';
        $attributes = implode('', array_map(static fn (int $i): string => " a$i='\">'\r\n\tb$i = \"'>\"", range(1, 50)));

        yield 'as eXeLearning writes it' => [ZipFactory::CONTENT_XML, true];

        yield 'without DOCTYPE' => [$xml.'<ode/>', true];

        yield 'single quotes' => ["<?xml version='1.0' encoding='utf8' standalone='no'?><!DOCTYPE ode SYSTEM 'content.dtd'><ode/>", true];

        yield 'byte order mark' => ["\xEF\xBB\xBF".$xml.'<ode/>', true];

        yield 'comment before the root' => [$xml."<!-- a [\n> --><!DOCTYPE ode><ode/>", true];

        yield 'an address of 999 characters' => ['<ode xmlns:a="'.str_repeat('b', 999).'"/>', true];

        yield 'an address of 1,000 characters' => ['<ode xmlns:a="'.str_repeat('b', 1000).'"/>', false];

        yield 'the same between single quotes' => ["<ode xmlns:a\n=\t'".str_repeat('b', 1000)."'/>", false];

        yield 'a prefix named in a text' => ['<ode><![CDATA["xmlns:a"'.str_repeat('b', 1000).']]></ode>', true];

        yield '100 attributes in a tag' => ['<ode><c'.$attributes.'/></ode>', true];

        yield '101 attributes in a tag' => ['<ode><c'.$attributes.' d=""/></ode>', false];

        yield 'declarations in the DOCTYPE' => ['<!DOCTYPE ode '.$subset.'><ode/>', false];

        yield 'declarations between comments' => ['<!-- a --><!DOCTYPE ode '.$subset.'><!-- b --><ode/>', false];

        yield 'declarations after a quote in a comment' => ['<!DOCTYPE ode [<!-- " --><!ENTITY name "><ode ">]><ode/>', false];

        yield 'root in the system identifier' => ['<!DOCTYPE ode SYSTEM "><ode " '.$subset.'><ode/>', false];

        yield 'UTF-16' => ["\xFF\xFE".mb_convert_encoding('<ode/>', 'UTF-16LE', 'UTF-8'), false];

        yield 'UTF-7' => ['<?xml version="1.0" encoding="UTF-7"?><ode/>', false];
    }

    public function testLimitsWhatADocumentAddsUpTo(): void
    {
        // 1,000,000: a sixtieth of its 1,200,000 characters, 500 for the prefix, 60 for the comment
        // (a thousandth of its length) and one for each "<", "&" and "=".
        $xml = '<ode xmlns:a="b"><!--'.str_repeat('x', 59_996).'-->&amp;'.str_repeat('=', 979_425);
        $xml = str_pad($xml, 1_200_000 - \strlen('</ode>'));
        self::assertNotNull(PackageMetadata::fromContentXml($xml.'</ode>'));

        $this->expectExceptionObject(new PackageException(PackageException::TOO_LARGE));
        PackageMetadata::fromContentXml($xml.' </ode>');
    }

    #[TestWith(['<ode><!-- a --><![CDATA[<!--->', ']]></ode>'])]
    #[TestWith(['<ode><![CDATA[<!--]]><!--->', '></ode>'])]
    public function testCountsTheDoubleHyphensOfComments(string $start, string $end): void
    {
        self::assertNotNull(PackageMetadata::fromContentXml('<ode><!---->'.str_repeat('-', 200_000).'</ode>'));

        $this->expectExceptionObject(new PackageException(PackageException::TOO_LARGE));
        PackageMetadata::fromContentXml($start.str_repeat('-', 50_000).$end);
    }

    #[TestWith(['<a:b/>'])]
    #[TestWith(["<a b:c\n=''/>"])]
    public function testCountsTheNamesWithAPrefix(string $element): void
    {
        self::assertNotNull(PackageMetadata::fromContentXml('<ode>'.str_repeat($element, 50_000).'</ode>'));

        $this->expectExceptionObject(new PackageException(PackageException::TOO_LARGE));
        PackageMetadata::fromContentXml('<ode>'.str_repeat($element, 100_000).'</ode>');
    }

    public function testAnErrorOfAPatternRefusesTheDocument(): void
    {
        $wide = '<ode a'.implode('="" a', range(1, 90)).'=""/>';
        self::assertNotNull(PackageMetadata::fromContentXml($wide));

        // Too few steps for the first pattern, and then only for the second one.
        $jit = ini_set('pcre.jit', '0');
        $limit = ini_set('pcre.backtrack_limit', '1');
        $first = PackageMetadata::fromContentXml('<ode/>');
        ini_set('pcre.backtrack_limit', '30');
        $second = PackageMetadata::fromContentXml($wide);
        ini_set('pcre.jit', $jit);
        ini_set('pcre.backtrack_limit', $limit);

        self::assertNull($first);
        self::assertNull($second);
    }

    #[DataProvider('longDocuments')]
    public function testTakesLittleOfPhpsMemory(string $xml, ?string $title): void
    {
        memory_reset_peak_usage();
        $before = memory_get_peak_usage();

        self::assertSame($title, PackageMetadata::fromContentXml($xml)?->title);
        self::assertLessThan(1_000_000, memory_get_peak_usage() - $before);
    }

    /**
     * @return iterable<string, array{string, ?string}>
     */
    public static function longDocuments(): iterable
    {
        yield 'comments' => ['<ode>'.str_repeat('<!---->', 100_000).'</ode>', ''];

        yield 'errors of the parser' => ['<ode>'.str_repeat('&a;', 50_000).'</ode>', null];

        yield 'values of a property' => [
            '<ode><odeProperties><odeProperty><key>pp_title</key><value>First</value>'.str_repeat('<value/>', 20_000).'</odeProperty></odeProperties></ode>',
            'First',
        ];
    }

    public function testMessagesOfTheParserAreNotPhpWarnings(): void
    {
        set_error_handler(static fn (int $level, string $message) => self::fail($message));
        PackageMetadata::fromContentXml('<?xml version="1.1"?><ode>&a;</ode>');
        restore_error_handler();

        // Those about xml:id are only silenced. PHPUnit fails on a warning.
        $previous = libxml_use_internal_errors(true);
        self::assertNotNull(PackageMetadata::fromContentXml('<ode><a xml:id="1"/><b xml:id="c"/><b xml:id="c"/></ode>'));
        self::assertSame([], libxml_get_errors());
        self::assertTrue(libxml_use_internal_errors($previous));
    }

    public function testMissingPropertiesAreEmpty(): void
    {
        $meta = PackageMetadata::fromContentXml('<ode xmlns="http://www.intef.es/xsd/ode"/>');

        self::assertNotNull($meta);
        self::assertSame('', $meta->title);
    }

    public function testReadsOnlyThePropertiesOfTheRoot(): void
    {
        $properties = '<odeProperties><odeProperty><key>pp_title</key><value>Nested</value></odeProperty></odeProperties>';

        self::assertSame('', PackageMetadata::fromContentXml('<ode><odeNavStructures>'.$properties.'</odeNavStructures></ode>')?->title);
    }

    public function testEditorBootstrapInjectsBaseAndConfig(): void
    {
        $html = EditorBootstrap::render(
            '<html><head><script src="./app/app.js"></script></head><body></body></html>',
            'https://lms.example/plugin/ExeLearning/dist/static',
            'https://lms.example',
            'https://lms.example/plugin/ExeLearning/download.php?id=1',
            'es'
        );

        self::assertStringContainsString('<base href="https://lms.example/plugin/ExeLearning/dist/static/">', $html);
        self::assertStringContainsString('src="https://lms.example/plugin/ExeLearning/dist/static/app/app.js"', $html);
        self::assertStringContainsString('"trustedOrigins":["https://lms.example"]', $html);
        self::assertStringContainsString('"parentOrigin":"https://lms.example"', $html);
        self::assertStringContainsString('"initialProjectUrl":"https://lms.example/plugin/ExeLearning/download.php?id=1"', $html);
    }

    public function testEditorBootstrapEscapesConfigForScriptContext(): void
    {
        $html = EditorBootstrap::render('<head></head>', 'https://x/s', 'https://x', 'https://x/d?a=</script><script>alert(1)</script>', 'es');

        self::assertStringNotContainsString('</script><script>alert(1)', $html);
    }

    public function testAvailabilityRequiresAnIsolatedEditor(): void
    {
        $dir = sys_get_temp_dir().'/exe-static-'.bin2hex(random_bytes(4));
        mkdir($dir);
        self::assertFalse(EditorBootstrap::isAvailable($dir));
        file_put_contents($dir.'/index.html', 'x');
        self::assertFalse(EditorBootstrap::isAvailable($dir));
        mkdir($dir.'/app');
        self::assertFalse(EditorBootstrap::isAvailable($dir));
        file_put_contents($dir.'/app/preview.html', 'preview');
        self::assertFalse(EditorBootstrap::isAvailable($dir));
        mkdir($dir.'/app/embedding');
        file_put_contents($dir.'/app/embedding/manifest.json', '{}');
        self::assertTrue(EditorBootstrap::isAvailable($dir));
        unlink($dir.'/app/embedding/manifest.json');
        rmdir($dir.'/app/embedding');
        unlink($dir.'/app/preview.html');
        rmdir($dir.'/app');
        unlink($dir.'/index.html');
        rmdir($dir);
    }
}
