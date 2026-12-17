"""Builds the Excel workbench test workbooks: python3 make-fixtures.py <path to an Excel-made vbaProject.bin>."""
import subprocess, sys, os, shutil, tempfile
import xlsxwriter

here = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'fixtures')

def fill(wb):
    data = wb.add_worksheet('Data')
    calc = wb.add_worksheet('Calc Sheet')
    summary = wb.add_worksheet('Summary')
    red = wb.add_format({'bg_color': '#FFC7CE', 'font_color': '#9C0006'})
    data.write_row('A1', ['Item', 'Qty', 'Price', 'Total'])
    for row in range(2, 12):
        data.write(f'A{row}', f'Item {row}')
        data.write(f'B{row}', row * 3)
        data.write(f'C{row}', row * 1.5)
        data.write_formula(f'D{row}', f'=B{row}*C{row}', None, row * 3 * row * 1.5)
    data.write_formula('D7', '=B7*C7+1', None, 0)
    data.write_formula('D12', '=SUM(D2:D11)')
    for row in range(2, 12):
        data.conditional_format(f'D{row}', {'type': 'cell', 'criteria': '>', 'value': 100, 'format': red})
    data.conditional_format('B2:B11', {'type': 'formula', 'criteria': '=$B2>20', 'format': red})
    data.data_validation('B2:B11', {'validate': 'integer', 'criteria': 'between', 'minimum': 0, 'maximum': 1000})
    calc.write('A1', 'Grand')
    calc.write_formula('B1', "=Data!D12")
    calc.write_formula('B2', "=SUM(Data!B2:B11)")
    calc.write_formula('B3', "=IFERROR(B1/B2,0)")
    calc.write_formula('B4', "=INDIRECT(\"Data!D2\")+NOW()*0")
    calc.write_formula('B5', "=Data!$C$2*TaxRate")
    summary.write_formula('A1', "='Calc Sheet'!B1")
    summary.write_formula('A2', "='Calc Sheet'!B3*2")
    summary.write_formula('A3', "=VLOOKUP(\"Item 3\",Data!A:D,4,FALSE)")
    summary.write_formula('A4', "=[1]Other!A1")
    wb.define_name('TaxRate', '=0.07')
    wb.define_name('Totals', "=Data!$D$2:$D$11")

wb = xlsxwriter.Workbook(os.path.join(here, 'book.xlsm'))
fill(wb)
wb.add_vba_project(sys.argv[1])
wb.close()

wb = xlsxwriter.Workbook(os.path.join(tempfile.gettempdir(), 'plain.xlsx'))
fill(wb)
wb.close()
out = tempfile.mkdtemp()
subprocess.run(['soffice', '--headless', '--convert-to', 'xlsx:Calc MS Excel 2007 XML', '--outdir', out, os.path.join(tempfile.gettempdir(), 'plain.xlsx')], check=True, capture_output=True)
shutil.copy(os.path.join(out, 'plain.xlsx'), os.path.join(here, 'calc-saved.xlsx'))

wb = xlsxwriter.Workbook(os.path.join(here, 'rules.xlsx'))
ws = wb.add_worksheet('Scores')
money = wb.add_format({'num_format': '#,##0.00', 'bg_color': '#DDEBF7', 'bold': True})
green = wb.add_format({'bg_color': '#C6EFCE', 'font_color': '#006100'})
for row, value in enumerate([5, 20, 35, 50, 65, 80, 95, 20, 110, 0], start=1):
    ws.write_number(row - 1, 0, value)
    ws.write_number(row - 1, 1, value)
    ws.write_number(row - 1, 2, value)
    ws.write_number(row - 1, 3, value)
    ws.write_number(row - 1, 4, value * 10.5, money)
ws.conditional_format('A1:A10', {'type': '3_color_scale'})
ws.conditional_format('B1:B10', {'type': 'data_bar'})
ws.conditional_format('C1:C10', {'type': 'icon_set', 'icon_style': '3_traffic_lights'})
ws.conditional_format('D1:D10', {'type': 'duplicate', 'format': green})
ws.conditional_format('E1:E10', {'type': 'top', 'value': 2, 'format': green})
wb.close()
