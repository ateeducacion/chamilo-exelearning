<?php

/* For licensing terms, see /license.txt */

declare(strict_types=1);

namespace Chamilo\PluginBundle\ExeLearning\Service;

use DOMDocument;
use DOMXPath;

use const LIBXML_NOBLANKS;
use const LIBXML_NOERROR;
use const LIBXML_NONET;
use const LIBXML_NOWARNING;

/**
 * Metadata read from a package's content.xml (ODE 2.0). Read-only: the
 * package itself is never rewritten.
 */
final readonly class PackageMetadata
{
    /**
     * How content.xml has to start: as plain UTF-8, with nothing declared inside
     * its DOCTYPE.
     */
    private const string XML_START = '~^(?:\xEF\xBB\xBF)?+'
        .'(?:<\?xml\s+version\s*=\s*["\']1\.\d["\'](?:\s+encoding\s*=\s*["\']UTF-?8["\'])?+(?:\s+standalone\s*=\s*["\'](?:yes|no)["\'])?+\s*+\?>)?+'
        .'(?:\s++|<!--(?>.*?-->)|<!DOCTYPE(?:[^\[>"\']|"[^"]*+"|\'[^\']*+\')*+>)*+'
        .'<[a-z_]~is';

    /**
     * A tag with more than 100 attributes, or a prefix with an address of 1,000
     * characters or more. Real courses have at most 11 and 28. Without \s, which
     * depends on the locale.
     */
    private const string SLOW_MARKUP = '~<[^ \t\r\n<>"\'=]++(?:[ \t\r\n]++[^ \t\r\n<>"\'=]++[ \t\r\n]*+=[ \t\r\n]*+(?:"[^"]*+"|\'[^\']*+\')){101}'
        .'|xmlns:[^<>"\':=]++=[ \t\r\n]*+(?:"[^"]{1000}|\'[^\']{1000})~';

    /**
     * The start of an element or an attribute whose name has a prefix. Real
     * courses have up to 20.
     */
    private const string PREFIXED_NAME = '~<[^ \t\r\n<>"\'=:/]++:|[ \t\r\n][^ \t\r\n<>"\'=:/]++:[^ \t\r\n<>"\'=:]++[ \t\r\n]*+=~';

    /**
     * The most that the count of the text and markup of content.xml, see below,
     * may be: twice that of the largest real course.
     */
    public const int MAX_SUM = 1_000_000;

    public function __construct(
        public string $title,
        public string $description,
        public string $language,
        public string $license,
        public string $version,
    ) {}

    /**
     * Parse content.xml. Returns null when it is not an ODE document written as
     * described above.
     *
     * Its DOCTYPE may name a DTD, which is never loaded (no LIBXML_NOENT or
     * LIBXML_DTDLOAD; LIBXML_NONET), but may not declare anything itself.
     *
     * @throws PackageException when it is too large
     */
    public static function fromContentXml(string $xml): ?self
    {
        // What takes memory or time to parse, outside PHP's memory_limit. A comment also
        // adds a thousandth of its length for each double hyphen inside it.
        $sum = \strlen($xml) / 60 + substr_count($xml, '<') + substr_count($xml, '=') + substr_count($xml, '&')
            + 500 * substr_count($xml, 'xmlns:') + 10 * preg_match_all(self::PREFIXED_NAME, $xml);
        $start = strpos($xml, '<!--');
        while (false !== $start && $sum <= self::MAX_SUM) {
            $end = strpos($xml, '-->', $start + 4);
            $end = false === $end ? \strlen($xml) : $end;
            $sum += ($end - $start) * substr_count($xml, '--', $start, $end - $start) / 1000;
            // That end can be part of the next start, as in "<!--->".
            $start = strpos($xml, '<!--', $end - 3);
        }
        if ($sum > self::MAX_SUM) {
            throw new PackageException(PackageException::TOO_LARGE);
        }
        if (1 !== preg_match(self::XML_START, $xml) || 0 !== preg_match(self::SLOW_MARKUP, $xml)) {
            return null;
        }

        $document = new DOMDocument();
        // Nothing reads the parser's errors, so PHP does not store them. The
        // options do not cover those about xml:id.
        $previous = libxml_use_internal_errors(false);
        $loaded = @$document->loadXML($xml, LIBXML_NONET | LIBXML_NOBLANKS | LIBXML_NOERROR | LIBXML_NOWARNING);
        libxml_use_internal_errors($previous);

        if (!$loaded || null === $document->documentElement || 'ode' !== $document->documentElement->localName) {
            return null;
        }

        $xpath = new DOMXPath($document);
        $read = static function (string $container, string $key) use ($xpath): string {
            $query = \sprintf(
                "(/*/*[local-name()='%s']/*[*[local-name()='key' and normalize-space()='%s']]/*[local-name()='value'])[1]",
                $container,
                $key
            );
            $node = $xpath->query($query)?->item(0);

            return null === $node ? '' : trim($node->textContent);
        };

        return new self(
            mb_substr($read('odeProperties', 'pp_title'), 0, 255),
            $read('odeProperties', 'pp_description'),
            mb_substr($read('odeProperties', 'pp_lang'), 0, 20),
            mb_substr($read('odeProperties', 'pp_license'), 0, 255),
            mb_substr($read('odeResources', 'exe_version'), 0, 50),
        );
    }
}
