<?php

/* For licensing terms, see /license.txt */

declare(strict_types=1);

namespace Chamilo\PluginBundle\ExeLearning\Tests\Unit\Service;

use Chamilo\PluginBundle\ExeLearning\Service\PackageException;
use Chamilo\PluginBundle\ExeLearning\Service\PackagePath;
use Chamilo\PluginBundle\ExeLearning\Service\PackageValidator;
use Chamilo\PluginBundle\ExeLearning\Tests\Support\ZipFactory;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\TestCase;

use const JSON_THROW_ON_ERROR;

/**
 * The validator is the only gate between an uploaded file and storage: every
 * rejection here is a file that would otherwise be extracted.
 */
final class PackageValidatorTest extends TestCase
{
    protected function tearDown(): void
    {
        ZipFactory::cleanup();
    }

    public function testAcceptsTheRealSamplePackageAndReadsItsMetadata(): void
    {
        $result = (new PackageValidator())->validate(__DIR__.'/../../fixtures/sample.elpx', 'sample.elpx');

        self::assertSame('Ejemplo', $result->metadata->title);
        self::assertSame('es', $result->metadata->language);
        self::assertArrayHasKey('index.html', $result->files);
        self::assertSame(hash_file('sha256', __DIR__.'/../../fixtures/sample.elpx'), $result->sha256);
    }

    public function testAcceptsAZipExtensionToo(): void
    {
        $result = (new PackageValidator())->validate(ZipFactory::valid(), 'exported.zip');

        self::assertSame('Test package', $result->metadata->title);
    }

    public function testAcceptsAnEntryWithTwoTimes(): void
    {
        // eXeLearning writes the time of an entry when it adds it, and again at the end of the ZIP.
        $bytes = (string) file_get_contents(ZipFactory::valid());
        $time = (int) strpos($bytes, "PK\x01\x02") + 12;
        $bytes[$time] = \chr(\ord($bytes[$time]) ^ 1);

        $result = (new PackageValidator())->validate(ZipFactory::raw($bytes), 'p.elpx');

        self::assertSame('Test package', $result->metadata->title);
    }

    /**
     * @param array<string, string> $entries
     */
    #[DataProvider('maliciousEntries')]
    public function testRejectsMaliciousEntryNames(array $entries, string $expected): void
    {
        $this->expectExceptionObject(new PackageException($expected));

        (new PackageValidator())->validate(ZipFactory::valid($entries), 'p.elpx');
    }

    /**
     * @return iterable<string, array{array<string, string>, string}>
     */
    public static function maliciousEntries(): iterable
    {
        yield 'parent traversal' => [['../evil.html' => 'x'], PackageException::UNSAFE_PATH];

        yield 'nested traversal' => [['content/../../evil.html' => 'x'], PackageException::UNSAFE_PATH];

        yield 'absolute path' => [['/etc/cron.d/evil' => 'x'], PackageException::UNSAFE_PATH];

        yield 'windows drive' => [['C:/evil.html' => 'x'], PackageException::UNSAFE_PATH];

        yield 'backslash' => [['content\..\evil.html' => 'x'], PackageException::UNSAFE_PATH];

        yield 'php file' => [['content/shell.php' => '<?php'], PackageException::UNSAFE_PATH];

        yield 'htaccess' => [['.htaccess' => 'x'], PackageException::UNSAFE_PATH];

        yield 'stream wrapper' => [['phar://x' => 'x'], PackageException::UNSAFE_PATH];
    }

    /**
     * The table is corpus/entry-names.json of https://github.com/ateeducacion/elpx-test-corpus, v0.6.1.
     */
    public function testAgreesWithTheEntryNamesOfTheCorpus(): void
    {
        $json = (string) file_get_contents(__DIR__.'/../../fixtures/entry-names.json');
        $names = json_decode($json, true, flags: JSON_THROW_ON_ERROR)['names'];
        self::assertNotEmpty($names);

        foreach ($names as $n) {
            // Accepted here: storage is not executed, and a course on PHP may attach it.
            if ('shell.php.txt' === $n['name']) {
                continue;
            }
            // The same three conditions as PackageValidator::checkEntry().
            $refused = !PackagePath::isSafe($n['name']) || PackagePath::isForbiddenName($n['name'])
                || substr_count($n['name'], '/') > 20;
            self::assertSame(null !== $n['refuse'], $refused, (string) json_encode($n));
        }
    }

    /**
     * Two entries with one name: the size that is checked is of one, and what is read is the other.
     * It is invalid/duplicate-entries of https://github.com/ateeducacion/elpx-test-corpus, v0.6.1.
     */
    public function testRejectsRepeatedEntries(): void
    {
        $this->expectExceptionObject(new PackageException(PackageException::INVALID_ZIP));
        (new PackageValidator())->validate(__DIR__.'/../../fixtures/duplicate-entries.elpx', 'p.elpx');
    }

    public function testRejectsSymlinks(): void
    {
        $path = ZipFactory::make(['content.xml' => ZipFactory::CONTENT_XML, 'index.html' => 'x', 'link' => '/etc/passwd'], ['link']);

        $this->expectExceptionObject(new PackageException(PackageException::SYMLINK));
        (new PackageValidator())->validate($path, 'p.elpx');
    }

    public function testRejectsAZipBombByCompressionRatio(): void
    {
        $path = ZipFactory::valid(['content/zeros.bin' => str_repeat("\0", 8 * 1_048_576)]);

        $this->expectExceptionObject(new PackageException(PackageException::COMPRESSION_RATIO));
        (new PackageValidator())->validate($path, 'p.elpx');
    }

    public function testRejectsTooManyEntries(): void
    {
        $path = ZipFactory::valid(['a.txt' => 'a', 'b.txt' => 'b', 'c.txt' => 'c']);

        $this->expectExceptionObject(new PackageException(PackageException::TOO_MANY_ENTRIES));
        (new PackageValidator(maxEntries: 4))->validate($path, 'p.elpx');
    }

    public function testRejectsContentLargerThanTheUncompressedLimit(): void
    {
        $this->expectExceptionObject(new PackageException(PackageException::TOO_LARGE));
        (new PackageValidator(maxUncompressedBytes: 100))->validate(ZipFactory::valid(['big.txt' => str_repeat('x', 200)]), 'p.elpx');
    }

    public function testDoesNotReadAContentXmlOverTheLimit(): void
    {
        // The random part keeps its compression ratio within the limit.
        $package = ZipFactory::make(['content.xml' => str_pad(random_bytes(1_000_000), 60_000_001)]);
        memory_reset_peak_usage();
        $before = memory_get_peak_usage();

        try {
            (new PackageValidator())->validate($package, 'a.elpx');
            self::fail('The package was accepted.');
        } catch (PackageException $exception) {
            self::assertSame(PackageException::TOO_LARGE, $exception->getMessage());
        }
        self::assertLessThan(5_000_000, memory_get_peak_usage() - $before);
    }

    public function testRejectsMoreThanTwentyNestedFolders(): void
    {
        $path = str_repeat('a/', 20).'b.txt';
        self::assertArrayHasKey($path, (new PackageValidator())->validate(ZipFactory::valid([$path => 'x']), 'p.elpx')->files);

        $this->expectExceptionObject(new PackageException(PackageException::UNSAFE_PATH));
        (new PackageValidator())->validate(ZipFactory::valid(['a/'.$path => 'x']), 'p.elpx');
    }

    public function testRejectsANegativeDeclaredSize(): void
    {
        self::assertSame(0, (new PackageValidator())->validate(ZipFactory::declaring(0), 'p.elpx')->files['a.txt']);

        $this->expectExceptionObject(new PackageException(PackageException::TOO_LARGE));
        (new PackageValidator())->validate(ZipFactory::declaring(-1), 'p.elpx');
    }

    public function testRejectsLegacyElpByExtension(): void
    {
        $this->expectExceptionObject(new PackageException(PackageException::LEGACY_ELP));
        (new PackageValidator())->validate(ZipFactory::valid(), 'old.elp');
    }

    public function testRejectsLegacyElpByContentv3(): void
    {
        $path = ZipFactory::make(['contentv3.xml' => '<x/>', 'index.html' => 'x']);

        $this->expectExceptionObject(new PackageException(PackageException::LEGACY_ELP));
        (new PackageValidator())->validate($path, 'renamed.elpx');
    }

    public function testRejectsArchivesWithoutContentXml(): void
    {
        $this->expectExceptionObject(new PackageException(PackageException::NOT_EXELEARNING));
        (new PackageValidator())->validate(ZipFactory::make(['index.html' => 'x']), 'p.elpx');
    }

    public function testRejectsContentXmlThatIsNotAnOdeDocument(): void
    {
        $this->expectExceptionObject(new PackageException(PackageException::NOT_EXELEARNING));
        (new PackageValidator())->validate(ZipFactory::make(['content.xml' => '<foo/>', 'index.html' => 'x']), 'p.elpx');
    }

    public function testRejectsPackagesWithoutIndexHtml(): void
    {
        $this->expectExceptionObject(new PackageException(PackageException::MISSING_INDEX));
        (new PackageValidator())->validate(ZipFactory::make(['content.xml' => ZipFactory::CONTENT_XML]), 'p.elpx');
    }

    public function testRejectsFilesThatAreNotZipArchives(): void
    {
        $this->expectExceptionObject(new PackageException(PackageException::INVALID_ZIP));
        (new PackageValidator())->validate(ZipFactory::raw('definitely not a zip'), 'p.elpx');
    }

    public function testRejectsTruncatedArchives(): void
    {
        $bytes = (string) file_get_contents(ZipFactory::valid());

        $this->expectExceptionObject(new PackageException(PackageException::INVALID_ZIP));
        (new PackageValidator())->validate(ZipFactory::raw(substr($bytes, 0, (int) (\strlen($bytes) * 0.6))), 'p.elpx');
    }

    public function testRejectsOtherExtensions(): void
    {
        $this->expectExceptionObject(new PackageException(PackageException::BAD_EXTENSION));
        (new PackageValidator())->validate(ZipFactory::valid(), 'p.docx');
    }
}
